/**
 * THE KEPT FACTS RIG (internal/notes/FORMAL.md, "Rigs"): the real server code (ogygia's handle,
 * render-page.ts, kept-facts.ts) driven along every step of the design KeptFacts
 * (internal/formal/designs/KeptFacts.tla), comparing what the code keeps and answers with the
 * design's state after each step.
 *
 * Each step of the design is a request through the handle, or time passing: a page render begins
 * (its handle runs, its loads record the visitor's data, its holes are minted, and its response
 * waits), its response is made (2xx or 500), a write (a POST) begins and waits, the visitor's data
 * changes, the write ends, a hole asks (a GET hole, a batch whose holes all carry one version, a
 * batch whose holes carry two, or a remote call rendering for the page with a version), or time
 * passes (the rig's one tick: to the keep time since the last page render answered). Each ask is
 * made one millisecond short of the keep time since the first page render that answered in its tick,
 * so a keep shorter than the design's is a miss the design does not make.
 * A hole asks with the version the page render wrote into its HTML, never one the rig works out:
 * a version no page render wrote yet is forged.
 * After each step the rig asks the code's store for every visitor's fresh facts at every version
 * (`KeptFacts.at` drops facts out of date, as the design's next ask would), and after an ask it
 * compares the answer: the page render's facts (a hit, no lookup) or the lookup's (one lookup, the
 * visitor's data now).
 */
import { vi } from 'vitest';
import * as devalue from 'devalue';
import { with_request_store } from '@sveltejs/kit/internal/server';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));

const { FIRST, PATHS } = vi.hoisted(() => ({
	FIRST: 'abcdef0126c1',
	PATHS: { server: '/landing', universal: '/universal', dev: '/unknown' } as Readonly<
		Record<string, string>
	>
}));

const reads_who = async () => {
	const { kit_render_context } = await import('../src/server/kit-context.ts');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			const request = kit_render_context().get('__request__') as {
				page: { data: { who?: string } };
			};
			$$renderer.push(`<p>${request.page.data.who ?? 'nobody'}</p>`);
		}
	};
};

vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions: { [FIRST]: reads_who } }),
	region_url: { [FIRST]: '/first.js' },
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: { [FIRST]: true },
	route_page_nodes: {
		[PATHS.server!]: { nodes: [true], universal: false },
		[PATHS.universal!]: { nodes: [true], universal: true }
	}
}));

const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { record_page } = await import('../src/page-seed-registry.ts');
const { kit_page_ready, kit_page_version } = await import('../src/server/kit-context.ts');
const { render_cache_clear } = await import('../src/server/render-cache.ts');
const { need_page_keys, reset_page_lookups } = await import('../src/server/render-page.ts');
const { cookie_jar, facts_address, KeptFacts, visitor_of } =
	await import('../src/server/kept-facts.ts');
export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'KeptFacts';
const ORIGIN = 'https://app.test';
const ADDRESS = '198.51.100.4';
/** The keep time the changelog of #2458 promises ("within 5 seconds"), not the code's constant. */
const KEEP_MS = 5_000;

type Entry = { at: string; pv: [string, number] | []; moves: number; age: number };
type State = {
	route: string;
	data: Record<string, number>;
	write: Record<string, string>;
	moves: Record<string, number>;
	render: Record<string, { at: string }>;
	kept: Entry[];
	shown: unknown[];
	last: { at: string; pv: [string, number] | []; how: string; got: Entry };
};
export type Plan = { states: State[]; walks: number[][] };

const kit_data = (data: Record<string, unknown>) =>
	`${JSON.stringify({
		type: 'data',
		nodes: [{ type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} }]
	})}\n`;

const headers_of = (v: string): Record<string, string> => ({
	cookie: `who=${v}`,
	'user-agent': `rig-${v}`
});

/** What a page render of `v` records with data `d`, as its holes render it from kept facts. */
const recorded = (v: string, d: number) => `${v}@${d}`;
/** What a lookup of `v`'s page gives, with data `d`. */
const looked_up = (v: string, d: number) => `${v}#${d}`;

/** A world the rig drives: the server's data for each visitor, its lookups, and the requests in
 *  flight. */
class Rig {
	readonly data: Record<string, number> = {};
	lookups = 0;
	readonly #renders = new Map<
		string,
		{ open: (ok: boolean) => void; done: Promise<Response>; who: string }
	>();
	readonly #writes = new Map<string, { open: () => void; done: Promise<unknown> }>();
	readonly #versions = new Map<string, string>();
	#first_answer: number | null = null;
	#last_answer: number | null = null;
	readonly route: string;
	readonly page: string;
	readonly endpoint: string;

	constructor(route: string) {
		this.route = route;
		this.page = `${ORIGIN}${PATHS[route]}`;
		this.endpoint = mint_server_region(FIRST, {});
	}

	serve(
		request: Request,
		v: string,
		resolve: () => Promise<Response>,
		remote = false
	): Promise<Response> {
		const url = new URL(request.url);
		const event = {
			url,
			request,
			getClientAddress: () => ADDRESS,
			cookies: { get: () => undefined, getAll: () => [] },
			route: { id: url.pathname.startsWith('/__ogygia__') || remote ? null : url.pathname },
			params: {},
			isDataRequest: false,
			isRemoteRequest: remote,
			setHeaders() {},
			platform: undefined,
			locals: {},
			fetch: async () => {
				this.lookups++;
				return new Response(kit_data({ who: looked_up(v, this.data[v] ?? 0) }));
			}
		};
		return with_request_store({ event, state: {} } as never, async () =>
			handle()({ event, resolve } as never)
		);
	}

	/** The page version a page render of `u` with data `d` wrote into its HTML, or a forged one when
	 *  none did yet. */
	version(u: string, d: number): string {
		return this.#versions.get(recorded(u, d)) ?? `forged${u}${d}`;
	}

	/** Moves the clock one millisecond short of the keep time since the first page render that
	 *  answered in this tick. */
	late(): void {
		if (this.#first_answer === null) return;
		const at = this.#first_answer + KEEP_MS - 1;
		if (at > Date.now()) vi.advanceTimersByTime(at - Date.now());
	}

	/** One tick: to the keep time since the last page render answered in this tick. */
	tick(): void {
		const at = Math.max(Date.now() + 1, (this.#last_answer ?? 0) + KEEP_MS);
		vi.advanceTimersByTime(at - Date.now());
		this.#first_answer = null;
		this.#last_answer = null;
	}

	async render_begins(v: string): Promise<void> {
		const gate = Promise.withResolvers<boolean>();
		const reached = Promise.withResolvers<void>();
		const d = this.data[v] ?? 0;
		const done = this.serve(new Request(this.page, { headers: headers_of(v) }), v, async () => {
			record_page(
				{
					data: { who: recorded(v, d) },
					url: { href: this.page },
					params: {},
					route: { id: PATHS[this.route]! }
				},
				false
			);
			const minted = kit_page_version(FIRST);
			reached.resolve();
			const ok = await gate.promise;
			return new Response(`<!doctype html><html><body>${minted}</body></html>`, {
				status: ok ? 200 : 500,
				headers: { 'content-type': 'text/html' }
			});
		});
		this.#renders.set(v, { open: gate.resolve, done, who: recorded(v, d) });
		await Promise.race([reached.promise, done]);
	}

	async render_answers(v: string, ok: boolean): Promise<void> {
		const r = this.#renders.get(v)!;
		this.#renders.delete(v);
		this.#first_answer ??= Date.now();
		this.#last_answer = Date.now();
		r.open(ok);
		const html = await (await r.done).text();
		const pv = /[?&]pv=([^&<"]+)/.exec(html)?.[1];
		if (pv !== undefined) this.#versions.set(r.who, pv);
	}

	async write_begins(v: string): Promise<void> {
		const gate = Promise.withResolvers<void>();
		const reached = Promise.withResolvers<void>();
		const request = new Request(`${ORIGIN}/api/cart`, {
			method: 'POST',
			body: '{}',
			headers: { referer: this.page, ...headers_of(v) }
		});
		const done = this.serve(request, v, async () => {
			reached.resolve();
			await gate.promise;
			return new Response('{}');
		});
		this.#writes.set(v, { open: gate.resolve, done });
		await Promise.race([reached.promise, done]);
	}

	async write_ends(v: string): Promise<void> {
		const w = this.#writes.get(v)!;
		this.#writes.delete(v);
		w.open();
		await w.done;
	}

	/** A hole of `v` asks for `u`'s data `d`: alone, in a batch whose holes all carry its version,
	 *  in batches whose holes carry two (beside a hole with none, and beside another version, each
	 *  way round), or a remote call rendering for the page with its version. What each request
	 *  rendered, and how many lookups each made. */
	async asks(
		v: string,
		u: string,
		d: number,
		how: string
	): Promise<{ out: string; lookups: number }[]> {
		this.late();
		const headers = { referer: this.page, 'sec-fetch-site': 'same-origin', ...headers_of(v) };
		const pv = this.version(u, d);
		const at = `${this.endpoint}&pv=${pv}`;
		const other = `${this.endpoint}&pv=${this.version(u, d === 0 ? 1 : 0)}`;
		const counted = async (ask: () => Promise<string>) => {
			const before = this.lookups;
			const out = await ask();
			return { out, lookups: this.lookups - before };
		};
		const batch = (holes: string[]) =>
			counted(async () => {
				const request = new Request(new URL('/__ogygia__', ORIGIN), {
					method: 'POST',
					body: JSON.stringify(holes),
					headers: { ...headers, 'content-type': 'application/json' }
				});
				return (await this.serve(request, v, async () => new Response(''))).text();
			});
		if (how === 'hole')
			return [
				await counted(async () =>
					(
						await this.serve(
							new Request(new URL(at, ORIGIN), { headers }),
							v,
							async () => new Response('')
						)
					).text()
				)
			];
		if (how === 'batch') return [await batch([at])];
		if (how === 'mixed')
			return [await batch([at, this.endpoint]), await batch([at, other]), await batch([other, at])];
		return [
			await counted(async () => {
				const request = new Request(`${ORIGIN}/_app/remote/abc/query`, { headers });
				await this.serve(
					request,
					v,
					async () => {
						need_page_keys(request, null, pv);
						await kit_page_ready(true);
						return new Response('{}');
					},
					true
				);
				return '';
			})
		];
	}

	/** The facts the code keeps for `u` at version `d`, fresh, as their text, or null. */
	kept(u: string, d: number): string | null {
		const jar = cookie_jar(`who=${u}`);
		const visitor = visitor_of(jar, new Headers(headers_of(u)), ADDRESS);
		const at = facts_address(visitor, new URL(this.page), this.version(u, d));
		return KeptFacts.get().at(at)?.text ?? null;
	}
}

type Step =
	| { kind: 'render_begins' | 'write_begins' | 'write_lands' | 'write_ends'; v: string }
	| { kind: 'render_answers'; v: string; ok: boolean }
	| { kind: 'asks'; v: string; pv: [string, number] | []; how: string }
	| { kind: 'ticks' };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function step_of(s: State, t: State): Step {
	for (const v of Object.keys(s.render)) {
		if (s.render[v]!.at === 'none' && t.render[v]!.at !== 'none')
			return { kind: 'render_begins', v };
		if (s.render[v]!.at !== 'none' && t.render[v]!.at === 'none')
			return {
				kind: 'render_answers',
				v,
				ok: s.route !== 'server' || !same(s.shown, t.shown)
			};
		if (s.write[v] !== t.write[v])
			return {
				kind:
					t.write[v] === 'begun'
						? 'write_begins'
						: t.write[v] === 'landed'
							? 'write_lands'
							: 'write_ends',
				v
			};
	}
	if (t.last.at !== 'none') return { kind: 'asks', v: t.last.at, pv: t.last.pv, how: t.last.how };
	return { kind: 'ticks' };
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** What differs between the code and the design in state `t`, after `step`, or null. */
function store_differs(rig: Rig, t: State): string | null {
	for (const u of Object.keys(t.data))
		for (let d = 0; d <= Math.max(1, ...Object.values(t.data)); d++) {
			const e = t.kept.find((x) => x.at === u && same(x.pv, [u, d]));
			const fresh = e !== undefined && t.moves[u] === e.moves;
			const want = fresh ? JSON.stringify({ who: recorded(u, d) }) : null;
			const got = rig.kept(u, d);
			if (got !== want)
				return `the code keeps ${got ?? 'nothing'} for ${u} at version ${d}, the design ${want ?? 'nothing'}`;
		}
	return null;
}

async function take(rig: Rig, step: Step, t: State): Promise<string | null> {
	switch (step.kind) {
		case 'render_begins':
			await rig.render_begins(step.v);
			return null;
		case 'render_answers':
			await rig.render_answers(step.v, step.ok);
			return null;
		case 'write_begins':
			await rig.write_begins(step.v);
			return null;
		case 'write_lands':
			rig.data[step.v] = (rig.data[step.v] ?? 0) + 1;
			return null;
		case 'write_ends':
			await rig.write_ends(step.v);
			return null;
		case 'ticks':
			rig.tick();
			return null;
		case 'asks': {
			const [u, d] = step.pv.length === 2 ? step.pv : [step.v, rig.data[step.v] ?? 0];
			const hit = t.last.got.at !== 'none';
			const want = hit
				? `<p>${recorded(t.last.got.at, t.last.got.pv[1] as number)}</p>`
				: `<p>${looked_up(step.v, rig.data[step.v] ?? 0)}</p>`;
			for (const { out, lookups } of await rig.asks(step.v, u, d, step.how)) {
				if (lookups !== (hit ? 0 : 1))
					return `the code looked the page up ${lookups} times, the design ${hit ? 'hits' : 'looks it up once'}`;
				if (step.how !== 'remote' && !out.includes(want))
					return `the code rendered ${out.slice(0, 200)}, the design ${want}`;
			}
			return null;
		}
	}
}

/** Walks `path` of `plan` from a fresh process; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	reset_page_lookups();
	render_cache_clear();
	const first = plan.states[path[0]!]!;
	const rig = new Rig(first.route);
	for (const v of Object.keys(first.data)) rig.data[v] = 0;
	const at_start = store_differs(rig, first);
	if (at_start) return `at the start: ${at_start}`;
	for (let i = 1; i < path.length; i++) {
		const s = plan.states[path[i - 1]!]!;
		const t = plan.states[path[i]!]!;
		const step = step_of(s, t);
		const d = (await take(rig, step, t)) ?? store_differs(rig, t);
		if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = process.hrtime.bigint();
	try {
		await walk_all(plan, stop_at_first, out);
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const s = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${s} s\n`);
	}
	return out;
}

async function walk_all(plan: Plan, stop_at_first: boolean, out: string[]): Promise<void> {
	for (const path of plan.walks) {
		const d = await walk(plan, path);
		if (d === null) continue;
		const steps = path
			.slice(1)
			.map(
				(s, i) => `  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[s]!))}`
			);
		out.push([d, 'the walk:', ...steps].join('\n'));
		if (stop_at_first) break;
	}
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

/** Holds time and the console for the walks. */
export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
}

export function rig_teardown(): void {
	reset_page_lookups();
	vi.useRealTimers();
	vi.restoreAllMocks();
}
