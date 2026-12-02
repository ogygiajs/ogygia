/**
 * `ogygia mcp` — a Model Context Protocol server that exposes the REAL ogygia compiler to an AI.
 *
 * The transform runs in plain Node (no browser, no WASM stub — the oxc parser auto-loads), so an AI
 * client (Claude Desktop / Claude Code / any MCP host) can hand ogygia a `.svelte` source and get back
 * the island map, the rewritten host, the wire shape, and any rule violations, in a form an AI can
 * reason over.
 *
 * Transport is stdio, newline-delimited JSON-RPC 2.0 (the MCP stdio contract). Hand-rolled on purpose:
 * zero runtime deps beyond ogygia's own compiler, so `npx ogygia mcp` just works wherever ogygia is
 * installed. Everything human-facing goes to STDERR — stdout is the protocol channel and must stay clean.
 *
 * @packageDocumentation
 */
import { createInterface } from 'node:readline';
import { dedent } from '@ogygia/core/plugin/utils';
import { createRequire } from 'node:module';
import { flights, scope, STALE, type Flights } from '@ogygia/machine';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { inspectRegions, scanRegions, type InspectedRegion } from '@ogygia/compiler/inspect';
import { line } from './messages.ts';

type FlagsInventory = typeof import('@ogygia/flags/inventory');
type FederationTools = typeof import('@ogygia/federation/internal/tools');
type Testing = typeof import('@ogygia/testing');
type ProfilerReading = typeof import('@ogygia/devtools/report');

const NOT_INSTALLED: ReadonlySet<string> = new Set([
	'MODULE_NOT_FOUND',
	'ERR_PACKAGE_PATH_NOT_EXPORTED'
]);

/** A module of the project this server was started in, never of a directory a tool is pointed at
 *  (test/mcp-flags-trust.test.ts); a failed load is not kept (test/mcp-report-load.test.ts). */
export function from_app<M>(name: string, spec: string): Flights<void, M> {
	return flights({
		name,
		run: async () => {
			const from = createRequire(path.join(process.cwd(), 'package.json'));
			return (await import(pathToFileURL(from.resolve(spec)).href)) as M;
		}
	});
}

/** The module, `null` when the project does not have it, or the error that broke its load. */
export async function load_from_app<M>(load: Flights<void, M>): Promise<M | null | Error> {
	try {
		const got = await load.get();
		return got === STALE ? null : got;
	} catch (e) {
		const code = (e as { code?: unknown }).code;
		// oxlint-disable-next-line ogygia/no-silent-failures -- not installed; each tool says so
		if (typeof code === 'string' && NOT_INSTALLED.has(code)) return null;
		return e instanceof Error ? e : new Error(String(e));
	}
}

const reading_load = from_app<ProfilerReading>(
	'profiler report reading',
	'@ogygia/devtools/report'
);
const inventory_load = from_app<FlagsInventory>('flag inventory', '@ogygia/flags/inventory');
const federation_load = from_app<FederationTools>(
	'federation tools',
	'@ogygia/federation/internal/tools'
);
const testing_load = from_app<Testing>('testing', '@ogygia/testing');

/** The profiler's report reading, or null when the project has no `@ogygia/devtools`. */
export async function load_profiler_reading(): Promise<ProfilerReading | null> {
	const got = await load_from_app(reading_load);
	return got instanceof Error ? null : got;
}

const TRAILING_SLASH_RE = /\/$/;
const HTTP_URL_RE = /^https?:\/\//i;
const WS_G = /\s+/g;

const require = createRequire(import.meta.url);
const { version } = require('../package.json') as { version: string };

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_NAME = 'ogygia';

type Attrs = Record<string, string | undefined>;
type Args = Record<string, unknown>;

/** A `render: 'deferred'` hole's timing (its `fetch`, default load); null for anything else. */
const hole_fetch = (attrs: Attrs): string | null =>
	attrs.render === 'deferred' ? String(attrs.fetch ?? 'load') : null;

/** A one-line, human/AI-legible label for what a mark's dials make it. */
function strategy_label(attrs: Attrs): string {
	if (attrs.region === 'raw') return 'held region (raw — HTML only, ships no JS)';
	const fetch = hole_fetch(attrs);
	if (fetch === 'interaction')
		return 'on-demand server island (HTML fetched on the first hover/focus/touch inside, morphed in; ships no JS)';
	if (fetch != null) return `server island (deferred, fetched on ${fetch})`;
	if (attrs.render === 'live') return 'live region (baked, revalidates in background)';
	if (attrs.wake === 'none') return 'lake (frozen server HTML, ships no JS)';
	const wake = attrs.wake ?? 'load';
	return `island (interactive, wakes on ${wake})${attrs.keep ? `, kept across nav as "${attrs.keep}"` : ''}`;
}

// ── tools ────────────────────────────────────────────────────────────────────

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

const text = (s: string): ToolResult => ({ content: [{ type: 'text', text: s }] });
const fail = (s: string): ToolResult => ({ content: [{ type: 'text', text: s }], isError: true });
const message_of = (e: unknown) => (e instanceof Error ? e.message : String(e));

const TOOLS = [
	{
		name: 'ogygia_compile',
		description: `Compile a Svelte component through the real ogygia transform (as it runs at build). Returns the island map (which imports became islands, with their render/wake dials and real ids) and the rewritten host module. Use this to see exactly what ogygia does to a component.`,
		inputSchema: {
			type: 'object',
			properties: {
				source: { type: 'string', description: 'The .svelte component source to compile.' },
				filename: { type: 'string', description: 'File name for ids/errors (default App.svelte).' },
				csr: {
					type: 'boolean',
					description:
						'true = compile the csr=true leg (ogygia steps aside, islands stripped to plain). Default false.'
				}
			},
			required: ['source']
		}
	},
	{
		name: 'ogygia_islands',
		description: `The island map only (no rewritten code): each marked import → its primitive (island / lake / server island / live / held region), its render+wake dials, and its build id. The fast overview.`,
		inputSchema: {
			type: 'object',
			properties: { source: { type: 'string', description: 'The .svelte component source.' } },
			required: ['source']
		}
	},
	{
		name: 'ogygia_check',
		description: `Check a component against ogygia rules. Runs the real transform and reports any [ogygia] build error it raises (writing to captured host state, illegal nesting, a non-literal macro argument, an island dynamic-import, …). Use this to validate a component an AI wrote before trusting it.`,
		inputSchema: {
			type: 'object',
			properties: {
				source: { type: 'string', description: 'The .svelte component source to validate.' }
			},
			required: ['source']
		}
	},
	{
		name: 'ogygia_explain',
		description: `Explain, in prose, what happens to each marked component at runtime: where its HTML comes from, when (or whether) its JS runs, and how its props cross the island boundary. The teaching view.`,
		inputSchema: {
			type: 'object',
			properties: { source: { type: 'string', description: 'The .svelte component source.' } },
			required: ['source']
		}
	},
	{
		name: 'ogygia_debug',
		description: `Debug a REAL running page. Loads a URL of your running ogygia app in a headless browser, lets its islands hydrate (scrolls to trigger \`visible\` islands; optionally clicks a selector to trigger an \`interaction\` one), then returns the ACTUAL runtime story per island from the devtools event bus: SSR → wire → connected → woke → hydrated (with timings), plus anomalies (SSR’d-but-never-connected, hydration failures), and for an app with a server transform any host the restore reached too late or could not put back exactly. Requires \`devtools()\` from \`@ogygia/devtools/vite\` listed beside \`ogygia()\` in the app’s vite.config (its dock on, the default) and Playwright installed. On the dev server the stream is always on; on a build, add \`?og-devtools=on\` to the URL so the server’s half of the story is in it too. Use this to see what really happened instead of reasoning from source.`,
		inputSchema: {
			type: 'object',
			properties: {
				url: {
					type: 'string',
					description: 'URL of a page on the running app (e.g. http://localhost:5173/blog).'
				},
				wait: {
					type: 'number',
					description: 'ms to wait for hydration to settle (default 2500, max 8000).'
				},
				scroll: {
					type: 'boolean',
					description: 'Scroll the page to trigger `visible` islands (default true).'
				},
				click: {
					type: 'string',
					description: 'Optional CSS selector to click, to wake an `interaction` island.'
				}
			},
			required: ['url']
		}
	},
	{
		name: 'ogygia_profile',
		description: `Profile the SERVER-SIDE render of a route — runs the whole thing itself, nothing to download. ASK THE USER which URL to profile before calling (they prefer to name the host): a full URL like \`http://localhost:5173/fr/fr\` (local) or \`https://app.com/fr/fr\` (remote). Pass it as \`url\`. A bare path is accepted too, but then the tool just asks you for the URL (and lists any local server it can see). Records N renders and returns a digest: verdict (compute- vs io-bound), render p50, CPU findings, time-by-category, hottest functions + components (Svelte names each after its file), network, heap. Clears a stale session (auto /reset + retry); leaves a live recording alone and says the profiler is busy. Requires the profiler turned on: \`devtools({ profiler: true })\` from \`@ogygia/devtools/vite\` in the app’s vite.config (the tool tells you how if missing). Prod build = real numbers; dev is indicative (the digest says which). For a report you already downloaded, use ogygia_profile_open.`,
		inputSchema: {
			type: 'object',
			properties: {
				url: {
					type: 'string',
					description:
						'Route to profile: a bare path (`/fr/fr`) = your local running server (auto-found), or a full URL (`https://app.com/fr/fr`) = that host.'
				},
				runs: {
					type: 'number',
					description: 'Profiled renders to record (default 5, max 50). More = steadier median.'
				},
				key: {
					type: 'string',
					description:
						'Profiler secret (sent as the x-profiler-key header) — needed only when the app set one (prod/locked).'
				},
				origin: {
					type: 'string',
					description:
						'Force a specific local origin (e.g. http://localhost:5173) when a bare path could match several running servers.'
				},
				base: { type: 'string', description: 'Profiler mount path (default /__profiler).' }
			},
			required: ['url']
		}
	},
	{
		name: 'ogygia_profile_open',
		description: `Open a downloaded \`.ogp\` profile and return the same digest as ogygia_profile — verdict, render p50, CPU findings, time-by-category, hottest functions + components, network, heap. A \`.ogp\` is the encrypted trace you download when a live report can’t be kept (serverless/Amplify evict it, or the browser can’t render it). It decrypts entirely from the FILE — no running server, no profiler login. The file is AES-encrypted with the key it was exported with; pass that as \`key\`. If you don’t have it, ask the user for the export key and retry. That key is the ONLY thing needed — it is not the app’s profiler secret, and holding the file + its key already authorizes reading it.`,
		inputSchema: {
			type: 'object',
			properties: {
				file: {
					type: 'string',
					description: 'Path to the .ogp file (absolute, or relative to the MCP server cwd).'
				},
				key: {
					type: 'string',
					description:
						'The export key the .ogp was made with. Omit only for a dev-key export; a wrong/absent key fails cleanly and asks for it.'
				}
			},
			required: ['file']
		}
	},
	{
		name: 'ogygia_scan',
		description: `Scan a WHOLE ogygia project: walks a directory for .svelte files, runs the real transform on each, and returns the entire island architecture (every island / lake / server island / held region, by file, with its render+wake dials) PLUS a lint pass — hard [ogygia] errors and soft anti-patterns the transform allows (island-in-island, wake:none+deferred, interaction+deferred). Use it to understand or audit a real app, not one snippet.`,
		inputSchema: {
			type: 'object',
			properties: {
				dir: {
					type: 'string',
					description:
						'Directory to scan, relative to the server cwd or absolute (default "src"; try "src/routes").'
				}
			}
		}
	},
	{
		name: 'ogygia_flags',
		description: `Inventory every flag() call site in a project — the same AST collector the build uses (real import bindings from ogygia, renames + namespaces included, literal names only). Live-scans src/, and diffs against the last build manifest (node_modules/.ogygia/flags-manifest.json) when present. Use it to audit rollouts, find dead flags, or list what ?og-exp can override.`,
		inputSchema: {
			type: 'object',
			properties: {
				dir: {
					type: 'string',
					description:
						'Project root (the directory containing src/ and node_modules/), relative to the server cwd or absolute. Default ".".'
				}
			}
		}
	},
	{
		name: 'ogygia_fragment',
		description: `Probe a federated ogygia app origin. Reports whether its fragment endpoint verifies signatures (an unsigned request should get 401 — a 200 means the endpoint is OPEN) and fetches the unsigned __catalog widget manifest (names + props, plus the typed-stub command). Use it BEFORE writing mount(peer) / peer.page() / peer.widget() code against a peer, or to sanity-check an exposed app in review.`,
		inputSchema: {
			type: 'object',
			properties: {
				origin: {
					type: 'string',
					description: 'The MFE origin, e.g. https://cms.internal or http://localhost:5174.'
				}
			},
			required: ['origin']
		}
	}
];

const map_line = (i: InspectedRegion) =>
	`- ${i.component} (as ${i.local}) — ${strategy_label(i.attributes)}${i.id ? ` · id ${i.id.slice(0, 8)}` : ''}`;

function tool_compile(args: Args): ToolResult {
	const source = String(args.source ?? '');
	const filename = String(args.filename ?? 'App.svelte');
	const csr = args.csr === true;
	if (!source.trim()) return fail('`source` is required.');
	const out = inspectRegions(source, { filename, csr });
	if (out.error?.leg === 'server')
		return fail(line('cli_transform_failed', { error: out.error.message }));
	const map = out.regions.length
		? out.regions.map(map_line).join('\n')
		: '(no marked components — the whole file is free server HTML)';
	const structured = JSON.stringify(
		{
			csr,
			islands: out.regions.map((i) => ({
				component: i.component,
				kind: i.kind,
				...i.attributes,
				id: i.id
			}))
		},
		null,
		2
	);
	return text(dedent`
		# ogygia transform — ${filename}${csr ? ' (csr=true leg)' : ''}

		## Island map (${out.regions.length})
		${map}

		## Structured
		\`\`\`json
		${structured}
		\`\`\`

		## Rewritten host module
		\`\`\`js
		${out.code ?? source}
		\`\`\`
	`);
}

function tool_islands(args: Args): ToolResult {
	const source = String(args.source ?? '');
	if (!source.trim()) return fail('`source` is required.');
	const out = inspectRegions(source);
	if (out.error?.leg === 'server')
		return fail(line('cli_transform_failed', { error: out.error.message }));
	const structured = out.regions.map((i) => ({
		component: i.component,
		local: i.local,
		kind: i.kind,
		...i.attributes,
		id: i.id
	}));
	return text(
		dedent`
			${out.regions.length} marked region(s)

			\`\`\`json
			${JSON.stringify(structured, null, 2)}
			\`\`\`
		`
	);
}

function tool_check(args: Args): ToolResult {
	const source = String(args.source ?? '');
	if (!source.trim()) return fail('`source` is required.');
	const out = inspectRegions(source);
	if (out.error)
		return text(dedent`
			❌ FAILS ogygia rules${out.error.leg === 'client' ? ' (client leg)' : ''}

			${out.error.message}
		`);
	return text('✅ passes ogygia rules — the transform accepts this component.');
}

function tool_explain(args: Args): ToolResult {
	const source = String(args.source ?? '');
	if (!source.trim()) return fail('`source` is required.');
	const out = inspectRegions(source);
	if (out.error?.leg === 'server')
		return fail(line('cli_transform_failed', { error: out.error.message }));
	if (!out.regions.length)
		return text(
			'This component marks nothing, so it ships as pure server HTML — zero JavaScript, no islands.'
		);
	return text(dedent`
		How this page behaves at runtime:

		${out.regions.map((i) => `• ${i.component}: ${i.explain}`).join('\n')}
	`);
}

async function tool_debug(args: Args): Promise<ToolResult> {
	const url = String(args.url ?? '');
	if (!url)
		return fail(
			'`url` is required — a page of a running ogygia app with `devtools()` (from `@ogygia/devtools/vite`) in its vite.config.'
		);
	const testing = await load_from_app(testing_load);
	if (!testing || testing instanceof Error)
		return fail(
			`ogygia_debug needs @ogygia/testing in ${process.cwd()} (the project this server runs in): \`npm i -D @ogygia/testing\`.${testing ? ` (${testing.message})` : ''}`
		);
	let chromium: (typeof import('playwright'))['chromium'];
	try {
		const spec = 'playwright';
		({ chromium } = (await import(spec)) as typeof import('playwright'));
	} catch {
		return fail(
			'ogygia_debug needs Playwright: `npm i -D playwright && npx playwright install chromium`.'
		);
	}
	let browser: Awaited<ReturnType<typeof chromium.launch>>;
	try {
		browser = await chromium.launch();
	} catch (e) {
		return fail(
			`could not launch a browser (${message_of(e)}). Try \`npx playwright install chromium\`.`
		);
	}
	try {
		const page = await browser.newPage();
		try {
			await page.goto(url, { waitUntil: 'load', timeout: 15000 });
		} catch (e) {
			return fail(`could not load ${url} — is the dev server up? (${message_of(e)})`);
		}
		const driver = { ...testing.playwrightDriver(page), addInitScript: undefined };
		const ogygia = new testing.Ogygia(driver, { timeout: 0 });
		try {
			const report = await ogygia.trace({
				scroll: args.scroll !== false,
				click: typeof args.click === 'string' ? args.click : undefined,
				wait: typeof args.wait === 'number' ? args.wait : undefined
			});
			return text(report.story);
		} catch (e) {
			return fail(`${url}: ${message_of(e)}`);
		}
	} finally {
		await browser.close();
	}
}

const ON_ORIGIN_PATH_RE = /^\/(?![/\\])/;
const LOCAL_PORTS: readonly number[] = [4173, 5173, 3000, 5174, 4174, 3001, 8080, 4321, 5175];

/** fetch with a hard deadline: a hung server cannot wedge the tool. */
export async function fetch_timeout(
	url: string | URL,
	opts: RequestInit,
	ms: number
): Promise<Response> {
	const ac = new AbortController();
	const deadline = scope();
	deadline.timeout(() => ac.abort(), ms);
	try {
		return await fetch(url, { ...opts, signal: ac.signal });
	} finally {
		deadline.close();
	}
}

/** The local origins that answer at `base` (a path starting with exactly one `/`), in
 *  `LOCAL_PORTS` order. It sends no key: a port is only listed here, and the profile itself
 *  (`profilePage`) carries the key to the one origin the user picks. */
export async function find_local_profiler(base: string): Promise<string[]> {
	if (!ON_ORIGIN_PATH_RE.test(base)) return [];
	const probes = LOCAL_PORTS.map(async (port) => {
		const origin = `http://localhost:${port}`;
		const at = new URL(base, origin);
		if (at.origin !== origin) return null;
		try {
			const r = await fetch_timeout(at, { redirect: 'manual' }, 700);
			return r.status !== 404 ? origin : null;
			// oxlint-disable-next-line ogygia/no-silent-failures -- nothing listening, or not http: no profiler on this origin
		} catch {
			return null;
		}
	});
	return (await Promise.all(probes)).filter((o): o is string => !!o);
}

const NOT_MOUNTED = (base: string, where: string) => dedent`
	The profiler is not mounted at ${base} on ${where}. Install @ogygia/devtools and turn it on in vite.config.ts:

	  import { devtools } from '@ogygia/devtools/vite';
	  plugins: [ogygia(), devtools({ profiler: true /* or { secret, path, … } */ }), sveltekit()]

	ogygia.handle() mounts it for you — no hooks wiring needed. Restart the server, then retry.
`;

async function tool_profile(args: Args): Promise<ToolResult> {
	const raw = String(args.url ?? '').trim();
	if (!raw)
		return fail(
			'`url` is required — a route path like `/fr/fr` (profiles your local running server), or a full URL like `https://app.com/fr/fr` (profiles that host).'
		);
	const profiler_base = String(args.base ?? '/__profiler').replace(TRAILING_SLASH_RE, '');
	const key = typeof args.key === 'string' ? args.key : '';
	const explicit_origin =
		typeof args.origin === 'string' && args.origin
			? args.origin.replace(TRAILING_SLASH_RE, '')
			: '';
	let url: string;
	if (HTTP_URL_RE.test(raw)) url = raw;
	else {
		const route = raw.startsWith('/') ? raw : `/${raw}`;
		if (!explicit_origin) {
			const hits = await find_local_profiler(profiler_base);
			const suggest = hits.length
				? `\n\n${dedent`
					Running locally right now with the profiler mounted — reply with one to use it:
					${hits.map((h) => `  • ${h}${route}`).join('\n')}
				`}`
				: `\n\n(No local server with the profiler is up — start \`vite dev\` / \`vite preview\`, or give a remote URL.)`;
			return fail(dedent`
				Which URL should I profile \`${route}\` on? Ask the user, then call ogygia_profile again with the full \`url\`.

				Local looks like http://localhost:5173${route}; remote like https://your-app.com${route}.${suggest}
			`);
		}
		url = explicit_origin + route;
	}
	const reading = await load_profiler_reading();
	if (!reading)
		return fail(
			`Profiling needs @ogygia/devtools in ${process.cwd()} (the project this server runs in): install it, then retry.`
		);
	const origin = new URL(url).origin;
	try {
		const report = await reading.profilePage(url, {
			runs: typeof args.runs === 'number' ? args.runs : 5,
			key,
			base: profiler_base
		});
		return text(reading.profileDigest(report));
	} catch (e) {
		const code = (e as { code?: unknown }).code;
		if (code === 'devtools_profiler_not_mounted') return fail(NOT_MOUNTED(profiler_base, origin));
		if (typeof code === 'string') return fail(message_of(e));
		return fail(`Could not reach ${origin} — is it running and reachable? (${message_of(e)})`);
	}
}

async function tool_profile_open(args: Args): Promise<ToolResult> {
	const file = String(args.file ?? '');
	if (!file) return fail('`file` is required — the path to a downloaded .ogp profile.');
	const key = typeof args.key === 'string' && args.key ? args.key : undefined;

	let bytes: Uint8Array;
	try {
		bytes = new Uint8Array(readFileSync(path.resolve(file)));
	} catch (e) {
		return fail(`could not read ${file}: ${message_of(e)}`);
	}
	const reading = await load_profiler_reading();
	if (!reading)
		return fail(
			'Opening a .ogp needs the profiler: install `@ogygia/devtools` in this app (run this from its root).'
		);
	const { is_ogp, ogp_decode, is_dump, report_json, profileDigest } = reading;
	if (!is_ogp(bytes)) return fail(`${file} is not an ogygia .ogp profile (bad magic).`);

	let dump: unknown;
	try {
		dump = await ogp_decode(bytes, key);
	} catch {
		return fail(
			key
				? `Could not open ${file} — that export key does not match this .ogp (its AES tag failed). Confirm the key it was exported with.`
				: `${file} is encrypted. Re-run with \`key\` set to the export key it was made with. Ask the user for it if you don’t have it — it is the .ogp’s own key, not the app’s profiler secret.`
		);
	}
	if (!is_dump(dump)) return fail(`${file} decrypted, but it is not an ogygia profiler dump.`);

	const report = report_json(dump.analysis, dump.meta, '/__profiler', dump.extras);
	const node = (dump.meta as { node?: string }).node;
	return text(
		dedent`
			> Imported from \`${file}\`${node ? ` · Node ${node}` : ''}

			${profileDigest({ ...report, links: undefined } as unknown as typeof report)}
		`
	);
}

function tool_scan(args: Args): Promise<ToolResult> {
	const dir = String(args.dir ?? 'src');
	return scanRegions(dir).then((scan) => {
		if (!scan.files)
			return fail(
				`No .svelte files found under ${dir} (cwd: ${process.cwd()}). Pass \`dir\` (e.g. "src" or "src/routes").`
			);
		if (!scan.regions.length)
			return text(
				`Scanned ${scan.files} .svelte file(s) under ${dir} — no marked regions. The whole tree is free server HTML.`
			);
		const kinds: Record<string, number> = {};
		const by_file = new Map<string, InspectedRegion[]>();
		for (const i of scan.regions) {
			kinds[i.kind] = (kinds[i.kind] ?? 0) + 1;
			(by_file.get(i.file) ?? by_file.set(i.file, []).get(i.file)!).push(i);
		}
		const map_lines = [...by_file.entries()]
			.map(
				([file, list]) =>
					`### ${file}\n${list.map((i) => `- ${i.component} (as ${i.local}) — ${strategy_label(i.attributes)}`).join('\n')}`
			)
			.join('\n\n');
		const kind_summary = Object.entries(kinds)
			.map(([k, n]) => `${n} ${k}`)
			.join(' · ');
		const nested = scan.warnings.filter((w) => w.rule === 'region-in-region');
		const preset_marks = scan.warnings.length - nested.length;
		const findings = scan.errors.length + nested.length;
		const vio_lines = [
			...scan.errors.map((e) => `- ❌ ${e.file}: ${e.message.replace(WS_G, ' ').trim()}`),
			...nested.map((w) => `- ⚠️ ${w.file}: ${w.message}`)
		].join('\n');
		const vio_block = findings
			? `\n\n${dedent`
				## ⚠️ Findings (${findings})
				${vio_lines}
			`}`
			: `\n\n## ✅ No rule violations across ${scan.files} files.`;
		const preset_note = preset_marks
			? `\n\n> ${preset_marks} import(s) use a \`preset\` — resolved from your \`ogygia({ presets })\` config at build, not checked here.`
			: '';
		return text(dedent`
			# ogygia scan — ${dir}

			${scan.regions.length} marked region(s) across ${by_file.size} file(s) (${scan.files} .svelte scanned) · ${kind_summary}

			## Island map
			${map_lines}${vio_block}${preset_note}
		`);
	});
}

async function tool_flags(args: Args): Promise<ToolResult> {
	const dir = String(args.dir ?? '.');
	const root = path.isAbsolute(dir) ? dir : path.resolve(process.cwd(), dir);
	const inventory = await load_from_app(inventory_load);
	if (inventory instanceof Error)
		return fail(
			`@ogygia/flags is installed in ${process.cwd()} but its inventory failed to load: ${inventory.message}`
		);
	if (!inventory)
		return text(
			`@ogygia/flags is not installed in ${process.cwd()} (the project this server runs in), so there are no flags to inventory. Flags are defined with \`flag('name', …)\` from '@ogygia/flags'.`
		);
	const inv = await inventory.flagInventory(root);

	if (!inv.sites.length && !inv.manifest)
		return text(
			`No flag() call sites under ${dir}/src (${inv.files} file(s) scanned), and no build manifest. Flags are defined with \`flag('name', …)\` from '@ogygia/flags' — literal names only (a dynamic first argument is invisible to the inventory).`
		);

	const by_name = new Map<string, typeof inv.sites>();
	for (const s of inv.sites) {
		const k = `${s.name} (flag)`;
		const list = by_name.get(k) ?? [];
		if (!list.length) by_name.set(k, list);
		list.push(s);
	}
	const site_lines = [...by_name.entries()]
		.map(([k, list]) => `### ${k}\n${list.map((s) => `- ${s.file}:${s.line}`).join('\n')}`)
		.join('\n\n');

	let manifest_note = `\n\n> Matches the last build's manifest.`;
	if (!inv.manifest)
		manifest_note = `\n\n> No build manifest yet — node_modules/.ogygia/flags-manifest.json appears after a client build.`;
	else if (inv.stale.length)
		manifest_note = `\n\n> ⚠️ In the last build's manifest but NOT in source now (deleted or renamed since): ${inv.stale.join(', ')}. Rebuild to refresh.`;
	const cut_note = inv.truncated
		? `\n\n> ⚠️ More than ${inv.files} source files: only the first ${inv.files} were read, so this list may be incomplete.`
		: '';

	return text(dedent`
		# ogygia flags — ${dir}

		${inv.names.length} flag(s) · ${inv.sites.length} call site(s) across ${inv.files} scanned file(s)

		${site_lines}${manifest_note}${cut_note}

		> Override in dev: \`?og-exp=<name>:<variant>\` (repeat or comma-separate). Prod honors overrides only behind \`decide({ overrides })\`.
	`);
}

const PAGE_POSTURE: ReadonlyMap<string | number, string> = new Map<string | number, string>([
	['signed', '🔒 signature-verified — an unsigned request is rejected (good)'],
	[
		'open',
		'⚠️ OPEN — served an UNSIGNED request. Unless this origin is private-network-only, add each caller as a peer with its public `key` in federate({ peers }) (or `open: true` on purpose).'
	],
	['absent', 'not exposed here (no /og/fragment/page — page mounting unavailable)'],
	['unreachable', '❌ unreachable (network error / timeout)']
]);

async function tool_fragment(args: Args): Promise<ToolResult> {
	const raw = String(args.origin ?? '');
	if (!raw) return fail('Pass `origin` — the MFE origin to probe (e.g. https://cms.internal).');
	let origin: string;
	try {
		origin = new URL(raw).origin;
	} catch {
		return fail(`Not a valid origin: ${raw}`);
	}
	const tools = await load_from_app(federation_load);
	if (!tools || tools instanceof Error)
		return fail(
			`Probing a peer needs @ogygia/federation in ${process.cwd()} (the project this server runs in): install it, then retry.${tools ? ` (${tools.message})` : ''}`
		);
	const { probe, catalog_read } = await tools.probe_peer(origin);
	const posture = PAGE_POSTURE.get(probe.pages) ?? `HTTP ${probe.pages}`;
	let widgets_block =
		catalog_read === 'not-json'
			? '__catalog returned non-JSON — not an ogygia widget catalog.'
			: 'No widget catalog (federate({ widgets }) not declared, or not an ogygia fragment origin).';
	if (probe.catalog) {
		const { names, widgets } = probe.catalog;
		const listed = names
			.map((n) => `- \`${n}(${(widgets[n]?.props ?? []).join(', ')})\``)
			.join('\n');
		widgets_block = names.length
			? dedent`
				${listed}

				Typed stubs: \`npx ogygia fragments ${origin} --out src/lib/widgets.ts\` (add \`--check\` in CI to fail on drift).
			`
			: 'Catalog mounted, zero widgets declared.';
	}

	return text(dedent`
		# ogygia fragment probe — ${origin}

		- routes endpoint (\`/og/fragment/page\`): ${posture}

		## Widgets (\`__catalog\`)
		${widgets_block}
	`);
}

/** A JSON value's type, in a tool schema's words. */
const json_type = (v: unknown): string => {
	if (Array.isArray(v)) return 'array';
	return v === null ? 'null' : typeof v;
};

/** The tool's error for the first argument that is not what its schema declares; null when all are.
 *  Checked once here, so a tool reads a declared string as a string (test/property-mcp-tools.test.ts). */
function wrong_args(name: string, args: unknown): ToolResult | null {
	if (json_type(args) !== 'object')
		return fail(`\`arguments\` must be an object, not ${json_type(args)}.`);
	const props = TOOLS.find((t) => t.name === name)?.inputSchema.properties as
		| Record<string, { type: string }>
		| undefined;
	for (const [k, p] of Object.entries(props ?? {})) {
		const v = (args as Args)[k];
		if (v != null && json_type(v) !== p.type)
			return fail(`\`${k}\` must be a ${p.type}, not ${json_type(v)}.`);
	}
	return null;
}

/** Run one tool, as the server does for a `tools/call`. @internal Exported for tests. */
export async function dispatch_tool(name: string, args: Args): Promise<ToolResult> {
	const wrong = wrong_args(name, args);
	if (wrong) return wrong;
	switch (name) {
		case 'ogygia_compile':
			return tool_compile(args);
		case 'ogygia_islands':
			return tool_islands(args);
		case 'ogygia_check':
			return tool_check(args);
		case 'ogygia_explain':
			return tool_explain(args);
		case 'ogygia_debug':
			return tool_debug(args);
		case 'ogygia_profile':
			return tool_profile(args);
		case 'ogygia_profile_open':
			return tool_profile_open(args);
		case 'ogygia_scan':
			return tool_scan(args);
		case 'ogygia_flags':
			return tool_flags(args);
		case 'ogygia_fragment':
			return tool_fragment(args);
		default:
			return fail(`Unknown tool: ${name}`);
	}
}

// ── JSON-RPC 2.0 over stdio ────────────────────────────────────────────────────

type Rpc = {
	jsonrpc?: string;
	id?: number | string | null;
	method?: string;
	params?: Record<string, unknown>;
};

function send(msg: Record<string, unknown>): void {
	process.stdout.write(`${JSON.stringify(msg)}\n`);
}
function log(...parts: unknown[]): void {
	process.stderr.write(`[ogygia mcp] ${parts.map(String).join(' ')}\n`);
}

function handle(msg: Rpc): void {
	const { id, params } = msg;
	const method = typeof msg.method === 'string' ? msg.method : undefined;
	if (method === undefined) {
		if (id != null)
			send({ jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request: no method' } });
		return;
	}
	if (method === 'initialize') {
		send({
			jsonrpc: '2.0',
			id,
			result: {
				protocolVersion: PROTOCOL_VERSION,
				capabilities: { tools: {} },
				serverInfo: { name: SERVER_NAME, version }
			}
		});
		return;
	}
	if (method === 'tools/list') {
		send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
		return;
	}
	if (method === 'tools/call') {
		const name = typeof params?.name === 'string' ? params.name : '';
		const args = (params?.arguments as Args) ?? {};
		dispatch_tool(name, args)
			.then((result) => send({ jsonrpc: '2.0', id, result }))
			.catch((e) =>
				send({
					jsonrpc: '2.0',
					id,
					result: fail(`Internal error: ${e instanceof Error ? e.message : String(e)}`)
				})
			);
		return;
	}
	if (method === 'ping') {
		send({ jsonrpc: '2.0', id, result: {} });
		return;
	}
	// Notifications (no id): nothing to answer. A message with an id is a request, whatever its
	// method says.
	if (id == null) return;
	send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
}

/** Start the stdio MCP server. Resolves when stdin closes (the client disconnected). */
export async function runMcp(): Promise<void> {
	log(
		`ogygia MCP server v${version} ready — ${TOOLS.length} tools (${TOOLS.map((t) => t.name.replace('ogygia_', '')).join(', ')})`
	);
	const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
	for await (const line of rl) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		let msg: Rpc;
		try {
			msg = JSON.parse(trimmed);
		} catch {
			log('dropped non-JSON line');
			continue;
		}
		// (not one message: nothing to answer, and no id to answer it with)
		if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
			log('dropped a line that is not one JSON-RPC message');
			continue;
		}
		try {
			handle(msg);
		} catch (e) {
			// every request is answered once: a client waits for its id (test/mcp-every-request.test.ts)
			const message = e instanceof Error ? e.message : String(e);
			log('handler threw:', message);
			if (msg.id != null)
				send({
					jsonrpc: '2.0',
					id: msg.id,
					error: { code: -32603, message: `Internal error: ${message}` }
				});
		}
	}
}
