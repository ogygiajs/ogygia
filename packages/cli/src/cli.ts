#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// `ogygia` CLI — `npx ogygia init`.
//
// One command to wire ogygia into a SvelteKit app: installs the package, registers the Vite plugin
// before `sveltekit()`, wires the server handle and the transport codec (merging/sequencing into any
// you already have), and drops the one-line keepalive layout that keeps SvelteKit building the client
// on all-`csr=false` apps. Optional markdown content collections via prompt or `--markdown`.
//
// This lives in the CORE package (not a separate `sv` add-on) so the command is simply `ogygia init`.
// A bin has none of `sv`'s community-add-on restrictions, so we depend on `@sveltejs/sv-utils` for the
// codemods and BUNDLE it into this file at build time — ogygia declares no extra runtime dependency.
// ─────────────────────────────────────────────────────────────────────────────
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import {
	type AstTypes,
	color,
	fileExists,
	loadFile,
	saveFile,
	svelteConfig,
	transforms
} from '@sveltejs/sv-utils';

// ── regexes
const JSON_INDENT_RE = /\n(\t| +)/;
const TRAILING_LFS_RE = /\n*$/;
const BACKSLASH_G = /\\/g;
const SINGLE_QUOTE_G = /'/g;
const PLACEHOLDER_ORIGIN = 'https://example.com';
const SITE_INIT_DOCS = 'https://ogygiajs.dev/docs/cli/commands#site-init';
// (the unscoped spelling is a layout an older CLI wrote — still ours)
const VITE_CONFIGS: readonly string[] = ['vite.config.ts', 'vite.config.js'];
const LOCKFILE_PM: readonly (readonly [string, string])[] = [
	['pnpm-lock.yaml', 'pnpm'],
	['yarn.lock', 'yarn'],
	['bun.lockb', 'bun'],
	['bun.lock', 'bun']
];
const CONTENT_SHELL_IMPORT_RE = /from ['"]@?ogygia\/content(\/docs-shell)?['"]/;

const require = createRequire(import.meta.url);
// This CLI ships inside `ogygia`, so our own version IS the version to pin the user's dependency to.
const { version } = require('../package.json') as { version: string };

// sv-utils `color` exposes semantic helpers (no bold/green/cyan/red) — alias to what we need.
const strong = color.command;
const accent = color.command;
const ok = color.success;
const bad = color.error;
const dim = color.dim;

// ── argv ─────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const command = argv[0];
const flags: ReadonlySet<string> = new Set(argv.slice(1).filter((a) => a.startsWith('-')));

if (
	command !== 'init' &&
	command !== 'site' &&
	command !== 'mcp' &&
	command !== 'ai' &&
	command !== 'keys' &&
	command !== 'fragments' &&
	command !== 'perf' &&
	command !== 'bisect'
) {
	const unknown = command && command !== 'help' && !command.startsWith('-');
	// (one template, flush left: the CLI runs before the app has core, so no dedent here)
	stdout.write(`${strong('ogygia')} ${dim(`v${version}`)}

Usage:
  ${accent('npx ogygia init')} ${dim('[--markdown] [--no-install] [-y]')}
  ${accent('npx ogygia site init')} ${dim('[--layout <path>] [--force] [--no-install] [-y]')}
  ${accent('npx ogygia keys')} ${dim('[name] (mint an Ed25519 pair for fragment-federation signing)')}
  ${accent('npx ogygia fragments')} ${dim('<origin> [--out <file>] [--check <file>] (typed widget-catalog stubs + CI drift check)')}
  ${accent('npx ogygia ai')} ${dim('(install the Claude skill + register the MCP server)')}
  ${accent('npx ogygia mcp')} ${dim('(stdio MCP server — hand ogygia components to an AI)')}
  ${accent('npx ogygia perf')} ${dim('--url <origin> --pages /a,/b [--baseline f.json] [--budget b.json] [--out f.json] [--md f.md]')}
  ${accent('npx ogygia bisect')} ${dim('--good <sha> [--bad HEAD] --page /x --build "<cmd>" --start "<cmd>" --url <origin>')}

${strong('perf')}  — renders pages under the SSR profiler on a running server, writes a snapshot, diffs it
  against a baseline under a budget, prints the verdict (exit 1 on a failure) and a PR comment (--md).
  ${dim('--runs 5 --key $OGYGIA_PROFILER_SECRET --label "$SHA" --no-fail --pages-file pages.json')}

${strong('bisect')}  — finds the first commit that made a page slower: builds and profiles commits between
  --good and --bad in a binary search (each in its own worktree) and names the culprit.

${strong('init')}  — wires ogygia into the SvelteKit app in the current directory.
  --markdown / --no-markdown   turn markdown content collections on/off (else you are asked)
  -y, --yes                    accept defaults, no prompts
  --no-install                 edit package.json but skip installing

${strong('site init')}  — scaffolds a docs site (site, content, routes, a Shell layout).
  --layout <path>              layout route to write (default ${dim('src/routes/+layout.svelte')})
  --force                      overwrite existing route/site files (the layout always asks)
  -y, --yes                    accept defaults, no prompts

${strong('keys')}  — prints a caller keypair as env lines (${dim('<NAME>_SIGNING_KEY')} stays with the caller,
  ${dim('<NAME>_PUBLIC_KEY')} goes to the apps it calls). Redirect where you like: ${dim('npx ogygia keys shell >> keys.env')}

${strong('fragments')}  — typed stubs for an MFE's widget catalog (its unsigned ${dim('__catalog')} manifest).
  ${dim('--out stubs.ts')} writes the stub; ${dim('--check stubs.ts')} exits 1 when the live catalog drifted (CI).

${strong('ai')}  — installs the ogygia Claude skill into ${dim('.claude/skills/ogygia/')} and registers the MCP
  server in ${dim('.mcp.json')}, so any agent on this repo gets the mental model + live compiler tools.

${strong('mcp')}  — runs a Model Context Protocol server on stdio. Point an MCP client at it to give an
  AI the real ogygia compiler: compile a component, read its island map, validate it, explain it.
`);
	process.exit(unknown ? 1 : 0);
}

const cwd = process.cwd();
let wantMarkdown: boolean | null = null;
if (flags.has('--markdown')) wantMarkdown = true;
else if (flags.has('--no-markdown')) wantMarkdown = false;
const yes = flags.has('-y') || flags.has('--yes');
const noInstall = flags.has('--no-install');

// ── small helpers ────────────────────────────────────────────────────────────
function die(msg: string): never {
	stdout.write(`\n${bad('✗')} ${msg}\n`);
	process.exit(1);
}

/** Read → transform → write, only touching disk when the content actually changes. */
function editFile(rel: string, transform: (content: string) => string): void {
	const before = loadFile(cwd, rel); // '' when absent
	const after = transform(before);
	if (after !== before) saveFile(cwd, rel, after);
}

async function confirm(question: string, fallback: boolean): Promise<boolean> {
	if (!stdin.isTTY) return fallback;
	const rl = createInterface({ input: stdin, output: stdout });
	const hint = fallback ? 'Y/n' : 'y/N';
	const answer = (await rl.question(`${accent('?')} ${question} ${dim(`(${hint})`)} `))
		.trim()
		.toLowerCase();
	rl.close();
	if (answer === '') return fallback;
	return answer === 'y' || answer === 'yes';
}

// ── AST predicates (shared with the wiring below) ────────────────────────────
/** Is `p` the spread element `...ogygia.transport`? */
function isOgygiaTransportSpread(p: AstTypes.ObjectExpression['properties'][number]): boolean {
	return (
		p.type === 'SpreadElement' &&
		p.argument.type === 'MemberExpression' &&
		p.argument.object.type === 'Identifier' &&
		p.argument.object.name === 'ogygia' &&
		p.argument.property.type === 'Identifier' &&
		p.argument.property.name === 'transport'
	);
}

/** Find a top-level `export const <name> = …` declarator in a Program AST, or null. */
function findExportedConst(
	ast: AstTypes.Program,
	name: string
): AstTypes.VariableDeclarator | null {
	for (const node of ast.body) {
		if (node.type !== 'ExportNamedDeclaration') continue;
		if (node.declaration?.type !== 'VariableDeclaration') continue;
		const d = node.declaration.declarations.find(
			(dc) => dc.id.type === 'Identifier' && dc.id.name === name
		);
		if (d) return d;
	}
	return null;
}

// ── preflight (shared by `init` and `site init`) ───────────────────────────
/** The parts of the app's package.json the CLI reads and writes; the rest round-trips untouched. */
type PackageJson = {
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
	[key: string]: unknown;
};

interface Preflight {
	pkg: PackageJson;
	pkgRaw: string;
	viteConfig: string;
	ext: 'ts' | 'js';
}

function preflight(): Preflight {
	const pkgRaw = loadFile(cwd, 'package.json');
	if (!pkgRaw) die(`no package.json in ${strong(cwd)} — run this inside your SvelteKit project.`);
	let pkg: PackageJson;
	try {
		pkg = JSON.parse(pkgRaw);
	} catch {
		die('package.json is not valid JSON.');
	}
	const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
	if (!allDeps['@sveltejs/kit']) {
		die('this does not look like a SvelteKit project (`@sveltejs/kit` is not a dependency).');
	}
	const viteConfig =
		VITE_CONFIGS.find((name) => fileExists(cwd, name)) ??
		die('could not find vite.config.ts or vite.config.js.');
	const ext = viteConfig.endsWith('.ts') || fileExists(cwd, 'tsconfig.json') ? 'ts' : 'js';
	return { pkg, pkgRaw, viteConfig, ext };
}

/** Add `ogygia@^version` (and `@ogygia/content@^version` for markdown) to dependencies, and this
 *  command (`@ogygia/cli`) to devDependencies — so `npx ogygia mcp` runs the local copy (idempotent). */
function addOgygiaDep(pf: Preflight, markdown: boolean): void {
	const wanted = markdown ? ['ogygia', '@ogygia/content'] : ['ogygia'];
	const missing = wanted.filter((name) => !pf.pkg.dependencies?.[name]);
	const cli_missing =
		!pf.pkg.devDependencies?.['@ogygia/cli'] && !pf.pkg.dependencies?.['@ogygia/cli'];
	if (missing.length || cli_missing) {
		pf.pkg.dependencies = { ...pf.pkg.dependencies };
		for (const name of missing) pf.pkg.dependencies[name] = `^${version}`;
		if (cli_missing)
			pf.pkg.devDependencies = { ...pf.pkg.devDependencies, '@ogygia/cli': `^${version}` };
		const indent = JSON_INDENT_RE.exec(pf.pkgRaw)?.[1] ?? '\t';
		saveFile(cwd, 'package.json', `${JSON.stringify(pf.pkg, null, indent)}\n`);
	}
}

/** A minimal `sv`-style file API over the real cwd, for helpers that expect `sv.file(path, edit)`. */
const svFileApi = {
	file(rel: string, edit: (content: string) => string | false): void {
		const before = loadFile(cwd, rel); // '' when absent
		const after = edit(before);
		if (after !== false && after !== before) saveFile(cwd, rel, after);
	}
};

function single_quoted(s: string): string {
	return `'${JSON.stringify(s).slice(1, -1).replace(SINGLE_QUOTE_G, "\\'")}'`;
}

function prerender_origin(): string | null {
	const prerender = svelteConfig
		.read(cwd)
		?.kit.properties.find(
			(p): p is AstTypes.Property =>
				p.type === 'Property' &&
				p.key.type === 'Identifier' &&
				p.key.name === 'prerender' &&
				p.value.type === 'ObjectExpression'
		)?.value as AstTypes.ObjectExpression | undefined;
	const origin = prerender?.properties.find(
		(p): p is AstTypes.Property =>
			p.type === 'Property' && p.key.type === 'Identifier' && p.key.name === 'origin'
	)?.value;
	return origin?.type === 'Literal' && typeof origin.value === 'string' ? origin.value : null;
}

function spreads_call(arr: AstTypes.ArrayExpression, name: string): boolean {
	return arr.elements.some(
		(e) =>
			e?.type === 'SpreadElement' &&
			e.argument.type === 'CallExpression' &&
			e.argument.callee.type === 'Identifier' &&
			e.argument.callee.name === name
	);
}

/**
 * Wire `.svx` support + (optionally) the async compiler into wherever the svelte/kit config lives —
 * a `svelte.config.{js,ts}` OR the `sveltekit({ … })` call in `vite.config`. `svelteConfig.edit`
 * routes each option to the right place. We MERGE (never clobber) an existing `preprocess`/`extensions`.
 */
function wireSvelteConfig(siteLayer: boolean): void {
	svelteConfig.edit({ sv: svFileApi, cwd }, ({ ast, js, property, override }) => {
		js.imports.addNamed(ast, { from: '@sveltejs/vite-plugin-svelte', imports: ['vitePreprocess'] });
		js.imports.addNamed(ast, {
			from: '@ogygia/content/vite',
			imports: ['preprocess', 'extensions']
		});

		// extensions — create `extensions()` if absent; if an array is already there, spread ours in.
		const extFallback = js.common.parseExpression('extensions()');
		const ext = property('extensions', { fallback: extFallback });
		if (ext !== extFallback && ext.type === 'ArrayExpression' && !spreads_call(ext, 'extensions')) {
			ext.elements.push(js.common.createSpread(js.common.parseExpression('extensions()')));
		}

		// preprocess — must include `...preprocess()`. Merge into an array; wrap a lone value.
		const ppFallback = js.common.parseExpression('[vitePreprocess(), ...preprocess()]');
		const pp = property('preprocess', { fallback: ppFallback });
		if (pp !== ppFallback) {
			const spread = js.common.createSpread(js.common.parseExpression('preprocess()'));
			if (pp.type === 'ArrayExpression') {
				if (!spreads_call(pp, 'preprocess')) pp.elements.push(spread);
			} else {
				// `[ <existing>, ...preprocess() ]` — parse a well-formed array, drop in the existing.
				const arr = js.common.parseExpression('[0, ...preprocess()]') as AstTypes.ArrayExpression;
				arr.elements[0] = pp;
				override({ preprocess: arr });
			}
		}

		// experimental.async — site-layer components use top-level `await`; the compiler needs this on.
		if (siteLayer) {
			const co = property('compilerOptions', { fallback: js.object.create({}) });
			const experimental = js.object.property(co, {
				name: 'experimental',
				fallback: js.object.create({})
			});
			js.object.property(experimental, {
				name: 'async',
				fallback: js.common.parseExpression('true')
			});
			const kitExperimental = property('experimental', { fallback: js.object.create({}) });
			js.object.property(kitExperimental, {
				name: 'remoteFunctions',
				fallback: js.common.parseExpression('true')
			});
		}
	});
}

/** Steps that wire the ogygia RUNTIME into the app (plugin, hooks, types). Shared by both commands. */
function wireOgygia(pf: Preflight, markdown: boolean, siteLayer = false): void {
	const { viteConfig, ext } = pf;

	// 1. Dependency — pinned to this CLI's own (matching) version.
	addOgygiaDep(pf, markdown);
	stdout.write(`  ${ok('✓')} dependency ${dim(`ogygia@^${version}`)}\n`);
	if (markdown) stdout.write(`  ${ok('✓')} dependency ${dim(`@ogygia/content@^${version}`)}\n`);

	// 2. vite.config — the ogygia() plugin BEFORE sveltekit() (mode: 'prepend'). Compiler/preprocess
	//    options do NOT go here — passing args to `sveltekit()` silently drops svelte.config settings
	//    (e.g. experimental.async). Those go through `wireSvelteConfig` below, to the right file.
	editFile(
		viteConfig,
		transforms.script(({ ast, js }) => {
			js.imports.addNamed(ast, { from: 'ogygia/vite', imports: ['ogygia'] });
			if (markdown)
				js.imports.addNamed(ast, { from: '@ogygia/content/vite', imports: ['content'] });
			// prepended in reverse: the list reads `ogygia(), content(…), …`
			if (markdown) js.vite.addPlugin(ast, { code: 'content({ markdown: {} })', mode: 'prepend' });
			js.vite.addPlugin(ast, { code: 'ogygia()', mode: 'prepend' });
		})
	);
	stdout.write(`  ${ok('✓')} ${viteConfig} ${dim('(plugin)')}\n`);

	// 2b. svelte config — `.svx` extensions + preprocessor (and the async compiler for the site layer).
	if (markdown) {
		wireSvelteConfig(siteLayer);
		stdout.write(
			`  ${ok('✓')} svelte config ${dim(siteLayer ? '(.svx + async + remote functions)' : '(.svx)')}\n`
		);
	}

	// 3. Universal hooks — the transport codec. Canonical: `export const transport = ogygia.transport`.
	//    Merge into an existing `transport` instead of clobbering the author's own codecs.
	editFile(
		`src/hooks.${ext}`,
		transforms.script(({ ast, js }) => {
			js.imports.addNamespace(ast, { from: 'ogygia', as: 'ogygia' });
			const existing = findExportedConst(ast, 'transport');
			const spread = () => js.common.createSpread(js.common.parseExpression('ogygia.transport'));

			if (!existing) {
				js.exports.createNamed(ast, {
					name: 'transport',
					fallback: js.variables.declaration(ast, {
						kind: 'const',
						name: 'transport',
						value: js.common.parseExpression('ogygia.transport')
					})
				});
				return;
			}
			const init = existing.init;
			if (init?.type === 'ObjectExpression') {
				if (!init.properties.some(isOgygiaTransportSpread)) init.properties.unshift(spread());
			} else if (
				init?.type === 'MemberExpression' &&
				init.object.type === 'Identifier' &&
				init.object.name === 'ogygia' &&
				init.property.type === 'Identifier' &&
				init.property.name === 'transport'
			) {
				// already exactly ogygia.transport
			} else if (init) {
				const wrapped = js.object.create({});
				wrapped.properties.push(spread(), js.common.createSpread(init));
				existing.init = wrapped;
			}
		})
	);
	stdout.write(`  ${ok('✓')} src/hooks.${ext} ${dim('(transport)')}\n`);

	// 4. Server hooks — the region endpoint. `addHooksHandle` sequences with an existing handle.
	editFile(
		`src/hooks.server.${ext}`,
		transforms.script(({ ast, js, comments }) => {
			js.imports.addNamespace(ast, { from: 'ogygia/server', as: 'ogygia' });
			js.kit.addHooksHandle(ast, {
				language: ext,
				newHandleName: 'ogygiaHandle',
				handleContent: 'ogygia.handle()',
				comments
			});
		})
	);
	stdout.write(`  ${ok('✓')} src/hooks.server.${ext} ${dim('(handle)')}\n`);

	// (The all-csr=false client-build keepalive needs no file — ogygia's Vite plugin injects a
	//  URL-less route during the build and removes it at process exit. We just gitignore the folder
	//  in case a build is ever hard-killed before cleanup.)
	editFile('.gitignore', (c) => {
		if (c.includes('.ogygia-keep-client')) return c;
		const line = `# ogygia build-time keep-client route (auto-removed; only survives a crashed build)
**/.ogygia-keep-client/
`;
		return c.trim() ? `${c.replace(TRAILING_LFS_RE, '\n\n')}${line}` : line;
	});

	// 5. Ambient types — one reference line so `svelte-check` / `tsc` resolve the `ogygia:*`
	//    modules the shipped source imports (and content's `import.meta.og.*` macros when markdown is
	//    on). TS projects only; never clobber an existing file.
	if (ext === 'ts') {
		const refs = ['ogygia/types', ...(markdown ? ['@ogygia/content/types'] : [])];
		editFile('src/ogygia.d.ts', (c) => {
			const missing = refs.filter((r) => !c.includes(`"${r}"`));
			if (!missing.length) return c;
			const head = c.trim() ? c.replace(TRAILING_LFS_RE, '\n\n') : '';
			return `${head}${missing.map((r) => `/// <reference types="${r}" />\n`).join('')}`;
		});
		stdout.write(`  ${ok('✓')} src/ogygia.d.ts ${dim('(types)')}\n`);
	}
}

/** Install with the detected package manager (best-effort). */
function installDeps(): void {
	const pm = LOCKFILE_PM.find(([lockfile]) => existsSync(path.join(cwd, lockfile)))?.[1] ?? 'npm';
	stdout.write(`\n  Installing with ${accent(pm)}…\n`);
	const res = spawnSync(pm, ['install'], {
		cwd,
		stdio: 'inherit',
		shell: process.platform === 'win32'
	});
	if (res.status !== 0) {
		stdout.write(`  ${bad('✗')} install failed — run ${accent(`${pm} install`)} yourself.\n`);
	}
}

// ── `ogygia init` ────────────────────────────────────────────────────────────
async function run() {
	const pf = preflight();
	// Markdown: flag wins, else prompt (default off), else default off in non-interactive.
	const markdown =
		wantMarkdown ??
		(yes ? false : await confirm('Add markdown content collections (.md / .svx)?', false));

	stdout.write(`\n${strong('ogygia')} — wiring your project…\n`);
	wireOgygia(pf, markdown);
	if (!noInstall) installDeps();

	const markdown_line = markdown
		? `  • Markdown is on: author .md / .svx content collections.\n`
		: '';
	stdout.write(`
${ok('✔')} ogygia is wired up.

Next:
  • Opt a route out of the client: ${dim('export const csr = false')} in its +page.
  • Make a component interactive:
      ${dim("import Counter from './Counter.svelte' with { wake: 'load' };")}
${markdown_line}  • Scaffold a docs site: ${accent('npx ogygia site init')}
  Docs: ${accent('https://ogygiajs.dev')}
`);
}

// ── `ogygia site init` ─────────────────────────────────────────────────────
// Scaffolds a docs site as REAL files — no build-time magic, no template to pick. It writes the
// PHAROS-LEVEL plumbing (site, content, the three-file mount, emit routes) and a layout that mounts
// `<Shell>` — the Shell is just a component you import, not a theme the CLI branches on. The layout is
// the one interactive decision (it's the file you own); everything else is created if absent, skipped
// if you already wrote it (unless `--force`). Agents can drive it non-interactively with flags + `-y`.

/** Write a file, creating parent dirs. Skips an existing file unless `overwrite`. Returns written?. */
function place(rel: string, content: string, overwrite: boolean): boolean {
	const existed = fileExists(cwd, rel);
	if (existed && !overwrite) {
		stdout.write(`  ${dim('•')} ${rel} ${dim('(exists, kept)')}\n`);
		return false;
	}
	const abs = path.join(cwd, rel);
	mkdirSync(path.dirname(abs), { recursive: true });
	writeFileSync(abs, content);
	stdout.write(`  ${ok('✓')} ${rel}${existed ? dim(' (overwritten)') : ''}\n`);
	return true;
}

/** `ogygia ai` — install the Claude skill + register the MCP server so agents on this repo get both. */
async function ai_install(): Promise<void> {
	stdout.write(`\n${strong('ogygia ai')} ${dim('— Claude skill + MCP server')}\n\n`);

	// 1. the skill (bundled at ai/SKILL.md, a sibling of dist/) → .claude/skills/ogygia/
	let skill: string;
	try {
		skill = readFileSync(new URL('../ai/SKILL.md', import.meta.url), 'utf8');
	} catch {
		die('could not read the bundled skill — ai/SKILL.md is missing from the ogygia package.');
	}
	place('.claude/skills/ogygia/SKILL.md', skill, true);

	// 2. the MCP server → .mcp.json (MERGE — never clobber other servers the project registered)
	const rel = '.mcp.json';
	const abs = path.join(cwd, rel);
	let cfg: { mcpServers?: Record<string, unknown>; [k: string]: unknown } = {};
	if (existsSync(abs)) {
		try {
			cfg = JSON.parse(readFileSync(abs, 'utf8'));
		} catch {
			die(`${rel} exists but is not valid JSON — fix or remove it, then re-run.`);
		}
	}
	cfg.mcpServers = cfg.mcpServers ?? {};
	const already = 'ogygia' in cfg.mcpServers;
	cfg.mcpServers.ogygia = { command: 'npx', args: ['ogygia', 'mcp'] };
	writeFileSync(abs, `${JSON.stringify(cfg, null, '\t')}\n`);
	stdout.write(
		`  ${ok('✓')} ${rel} ${dim(already ? '(ogygia server updated)' : '(ogygia server added)')}\n`
	);

	// 3. next steps
	// (no tool count: the list lives in mcp.js, loaded only by URL; the server's ready line counts)
	stdout.write(`
${ok('✓')} done — any agent on this repo now has:
  • the ${accent('ogygia')} skill — the mental model, read before inventing a workaround.
  • live tools via the MCP server ${dim('(the compiler, the checker, the profiler, the devtools and more)')}.

  In Claude Code the ${accent('.mcp.json')} server loads on next start ${dim('(approve it when prompted)')}.
  Sanity-check the server: ${accent('npx ogygia mcp')} ${dim('→ should log “ready — N tools (…)”, then Ctrl-C.')}
`);
}

async function site_init(): Promise<void> {
	// argv: site init [--layout p] [--force] [-y] [--no-install]
	if (argv[1] !== 'init') {
		stdout.write(`${strong('ogygia site')} ${dim(`v${version}`)}

Usage:
  ${accent('npx ogygia site init')} ${dim('[--layout <path>] [--force] [--no-install] [-y]')}

Scaffolds a docs site (site + content + routes + a Shell layout).
`);
		process.exit(argv[1] ? 1 : 0);
	}

	const rest = argv.slice(2);
	let flagLayout: string | undefined;
	for (let i = 0; i < rest.length; i++) {
		if (rest[i] === '--layout') flagLayout = rest[++i];
	}
	const restFlags = new Set(rest.filter((a) => a.startsWith('-')));
	const force = restFlags.has('--force');
	const yesP = restFlags.has('-y') || restFlags.has('--yes');
	const noInstallP = restFlags.has('--no-install');

	const pf = preflight();

	// The layout — the ONE file you own. Its DIRECTORY is where the docs mount; a nested layout
	// (e.g. src/routes/docs/+layout.svelte) mounts the site under that URL prefix.
	const layoutRel = (flagLayout || 'src/routes/+layout.svelte').replace(BACKSLASH_G, '/');
	if (!layoutRel.startsWith('src/routes/') || path.basename(layoutRel) !== '+layout.svelte') {
		die(`--layout must be a +layout.svelte under src/routes (got ${strong(layoutRel)}).`);
	}
	const routeDir = path.posix.dirname(layoutRel); // 'src/routes' | 'src/routes/docs'
	const sub = routeDir.slice('src/routes'.length); // '' | '/docs'
	const urlBase = sub; // mount prefix in URLs ('' = root)
	const rd = (rel: string) => path.posix.join(routeDir, rel);
	const siteBase = urlBase ? `\n\tbase: ${single_quoted(urlBase)},` : '';
	const configOrigin = prerender_origin();
	const origin = configOrigin ?? PLACEHOLDER_ORIGIN;
	const originLine =
		configOrigin === null
			? `\t\t// Your site's public address: the sitemap and llms.txt link to it. Change it before you deploy.\n\t\torigin: ${single_quoted(origin)}`
			: `\t\torigin: ${single_quoted(origin)}`;

	stdout.write(`\n${strong('ogygia site')} — scaffolding your docs site…\n`);

	// Wire the ogygia runtime (plugin + markdown + hooks). Idempotent; the site layer needs .svx, the async
	// compiler (its components use top-level await), and the server handle.
	wireOgygia(pf, true, true);

	const olderSite = ['src/lib/docs.ts', rd('[...slug]/+page.ts')].filter((f) => fileExists(cwd, f));
	if (olderSite.length > 0) {
		stdout.write(`  ${dim('•')} ${olderSite.join(', ')} ${dim('(an older site, kept)')}
${accent('!')} Wrote no site files beside it. To move it, put the collection in ${strong('src/lib/docs.server.ts')} and its remote functions in ${strong('src/lib/docs.remote.ts')}: ${accent(SITE_INIT_DOCS)}
`);
		if (!noInstallP) installDeps();
		return;
	}

	// The site — nav, doc resolver, search, sitemap/llms/raw, prev/next. Never clobbered without --force.
	place(
		'src/lib/docs.server.ts',
		`import { content, outline, site } from '@ogygia/content';

// A docs collection: every file under \`src/content/docs\` becomes a page. Its id is the path below
// \`content/docs\` without the extension, so \`guides/deploy.svx\` is served at \`/guides/deploy\`.
// This file ends in \`.server.ts\`, so Kit never lets client code import the collection.
const guides = content({
	loader: import.meta.og.loader.markdown('../content/docs')
});

// \`site()\` mints the site the server routes and the remote functions read.
export const docs = site({
	outline: outline([{ label: 'Docs', items: guides }]),
	prevNext: 'graph',${siteBase}
	data: {
		title: 'Docs',
		description: 'Your docs, built with ogygia.',
${originLine}
	}
});
`,
		force
	);
	place(
		'src/lib/docs.remote.ts',
		`import { remotes } from '@ogygia/content/server';
import { docs } from './docs.server';

// The remote functions pages and the layout read the site through. Only these cross to the page.
export const { nav, meta, page } = remotes(docs);
`,
		force
	);

	// Starter content (two pages) — only if the docs folder has no pages yet.
	const hasContent = globHasSvx(path.join(cwd, 'src/content/docs'));
	if (!hasContent || force) {
		place(
			'src/content/docs/introduction.svx',
			`---
title: Introduction
summary: What this site is.
---

Welcome to your docs, built with **ogygia**. The page title comes from the
frontmatter above, so start the body at \`##\`. Every \`.svx\` file in \`src/content/docs\`
becomes a page — this one lives at \`src/content/docs/introduction.svx\`.

## What you get

The shell gives you navigation, full-text search (press \`⌘K\`), an on-this-page rail,
and light / dark out of the box.
`,
			force
		);
		place(
			'src/content/docs/getting-started.svx',
			`---
title: Getting started
summary: Add your own pages.
---

Drop a new \`.svx\` file into \`src/content/docs\` and it becomes a page. The file path is
the URL: \`src/content/docs/guides/deploy.svx\` is served at \`/guides/deploy\`.

## Live components

Because ogygia renders islands, you can place an interactive Svelte component right in
your prose and it hydrates on its own — no client bundle for the rest of the page.
`,
			force
		);
	} else {
		stdout.write(`  ${dim('•')} src/content/docs ${dim('(has pages, kept)')}\n`);
	}

	// Doc route — the three-file mount + the render page.
	place(
		rd('[...slug]/+page.server.ts'),
		`import { docs } from '$lib/docs.server';

// The three-file mount: page options are yours; load + entries come off the site.
export const prerender = true;
export const load = docs.load;
export const entries = docs.entries;
`,
		force
	);
	place(
		rd('[...slug]/+page.svelte'),
		`<script lang="ts">
	import { page } from '$app/state';
	import { Doc } from '@ogygia/content';
	import * as docs from '$lib/docs.remote';

	// csr=false: the body renders in this route's SSR pass, so islands inside the .svx hydrate.
	const view = (await docs.page(page.params.slug ?? ''))!;
</script>

<Doc {view} />
`,
		force
	);

	// Route options for the subtree (csr=false server islands, prerendered).
	place(
		rd('+layout.ts'),
		`// ogygia renders server-side islands — opt this subtree out of the SPA client and prerender it.
export const csr = false;
export const prerender = true;
`,
		force
	);

	// Home page (the mount root) — a landing that links into the first doc, so \`/\` never 404s.
	place(
		rd('+page.svelte'),
		`<script lang="ts">
	import { nav } from '$lib/docs.remote';

	// \`nav()\` is plain data — queryable outside the sidebar. Find the first real page to link to.
	const tree = await nav();
	const first = tree
		.flatMap((n) => (n.kind === 'group' ? n.items : [n]))
		.find((n) => n.kind === 'leaf');
</script>

<svelte:head><title>Docs</title></svelte:head>

<div class="og-home">
	<h1 class="og-home-title">Your docs</h1>
	<p class="og-home-lede">Built with ogygia. Edit this page and the sidebar in your project.</p>
	{#if first && first.kind === 'leaf'}
		<a class="og-home-cta" href={first.href}>Start reading → {first.title}</a>
	{/if}
</div>

<style>
	.og-home { max-width: 42rem; margin: 0 auto; padding: 4rem 0; }
	.og-home-title { margin: 0 0 0.5rem; font-size: 2rem; letter-spacing: -0.02em; }
	.og-home-lede { margin: 0 0 1.5rem; color: var(--og-text-dim, #5b6069); }
	.og-home-cta { color: var(--og-accent, #0d9488); font-weight: 600; text-decoration: none; }
</style>
`,
		force
	);

	// The layout — the one file that might already be yours. Three cases:
	//  · absent            → write it.
	//  · already our Shell layout → keep it, so re-running is idempotent (the "redeemable" case).
	//  · a DIFFERENT layout you wrote  → never clobber without opt-in: `--force`, or a "yes" at the
	//    interactive prompt. `-y` (accept safe defaults) does NOT clobber — it aborts with guidance.
	const layoutBody = `<script lang="ts">
	import DocsShell from '@ogygia/content/docs-shell';
	// Styling is opt-in — import the stock look here, or delete these two lines and bring your own
	// CSS against the \`.og-*\` hooks.
	import '@ogygia/content/theme.css';
	import '@ogygia/content/shell.css';
	import { meta } from '$lib/docs.remote';

	let { children } = $props();
	const shell = await meta();
</script>

<DocsShell meta={shell} base=${JSON.stringify(urlBase)} title="Docs">
	{@render children()}
</DocsShell>
`;
	const layoutExisted = fileExists(cwd, layoutRel);
	const layoutIsOurs =
		layoutExisted &&
		CONTENT_SHELL_IMPORT_RE.test(loadFile(cwd, layoutRel)) &&
		loadFile(cwd, layoutRel).includes('Shell');

	if (!layoutExisted || force) {
		place(layoutRel, layoutBody, true);
	} else if (layoutIsOurs) {
		stdout.write(`  ${dim('•')} ${layoutRel} ${dim('(ogygia shell, kept)')}\n`);
	} else {
		const proceed =
			stdin.isTTY && !yesP
				? await confirm(`${strong(layoutRel)} exists — overwrite EVERYTHING in it?`, false)
				: false;
		if (!proceed) {
			die(
				`${strong(layoutRel)} already exists. Re-run with ${accent('--force')} to overwrite it, or ${accent('--layout <path>')} to write the shell somewhere else.`
			);
		}
		place(layoutRel, layoutBody, true);
	}

	// Emit routes — search index, sitemap, llms.txt, raw markdown, and the no-JS /search page.
	place(
		rd('search.json/+server.ts'),
		`import { docs } from '$lib/docs.server';

export const prerender = true;
export const GET = docs.emit.search();
`,
		force
	);
	place(
		rd('sitemap.xml/+server.ts'),
		`import { docs } from '$lib/docs.server';

export const prerender = true;
export const GET = docs.emit.sitemap();
`,
		force
	);
	place(
		rd('llms.txt/+server.ts'),
		`import { docs } from '$lib/docs.server';

export const prerender = true;
export const GET = docs.emit.llms();
`,
		force
	);
	place(
		rd('[...slug].md/+server.ts'),
		`import { docs } from '$lib/docs.server';

// Every doc, served as raw markdown at \`<slug>.md\` (great for LLMs and \`view source\`).
export const prerender = true;
const raw = docs.emit.raw();
export const GET = raw.GET;
export const entries = raw.entries;
`,
		force
	);
	place(
		rd('search/+page.server.ts'),
		`import { docs } from '$lib/docs.server';
import type { PageServerLoad } from './$types';

// No-JS search: the /search page renders results server-side. With JS, the ⌘K palette takes over.
export const prerender = false;
export const load: PageServerLoad = async ({ url }) => {
	const q = (url.searchParams.get('q') ?? '').trim();
	return { q, hits: q ? await docs.search(q) : [] };
};
`,
		force
	);
	place(
		rd('search/+page.svelte'),
		`<script lang="ts">
	import { SearchPage } from '@ogygia/content';
	let { data } = $props();
</script>

<svelte:head><title>Search</title></svelte:head>

<SearchPage q={data.q} hits={data.hits} />
`,
		force
	);

	// A friendly error page (uses the theme tokens so it matches the shell).
	place(
		rd('+error.svelte'),
		`<script lang="ts">
	import { page } from '$app/state';
</script>

<div class="og-err">
	<p class="og-err-code">{page.status}</p>
	<h1 class="og-err-title">{page.status === 404 ? 'Page not found' : 'Something went wrong'}</h1>
	<p class="og-err-msg">{page.error?.message ?? 'Unknown error'}</p>
	<a class="og-err-home" href=${JSON.stringify(urlBase || '/')}>← Back to the docs</a>
</div>

<style>
	.og-err { max-width: 32rem; margin: 0 auto; padding: 6rem 1.5rem; text-align: center; }
	.og-err-code { margin: 0; font-size: 3rem; font-weight: 800; letter-spacing: -0.03em; color: var(--og-text-faint, #9096a1); }
	.og-err-title { margin: 0.25rem 0 0.5rem; font-size: 1.4rem; }
	.og-err-msg { margin: 0 0 1.5rem; color: var(--og-text-dim, #5b6069); }
	.og-err-home { color: var(--og-accent, #0d9488); text-decoration: none; font-weight: 600; }
</style>
`,
		force
	);

	if (!noInstallP) installDeps();

	const placeholderLeft = loadFile(cwd, 'src/lib/docs.server.ts').includes(
		single_quoted(PLACEHOLDER_ORIGIN)
	);
	const originStep = placeholderLeft
		? `  • Change the placeholder origin (${PLACEHOLDER_ORIGIN}) in ${dim('src/lib/docs.server.ts')} to your site's address: the sitemap and llms.txt link to it.\n`
		: '';
	stdout.write(`
${ok('✔')} your docs site is scaffolded.

Next:
  • Start it: ${accent('npm run dev')} ${dim(`(then open ${urlBase || '/'})`)}
  • Write pages in ${dim('src/content/docs')} — the file path is the URL.
${originStep}  • Tune the site (nav, versions, i18n) in ${dim('src/lib/docs.server.ts')}.
  Docs: ${accent('https://ogygiajs.dev')}
`);
}

/** True if any `.svx` file exists anywhere under `dir`. */
function globHasSvx(dir: string): boolean {
	let stack = [dir];
	while (stack.length) {
		const d = stack.pop()!;
		let entries;
		try {
			entries = readdirSync(d, { withFileTypes: true });
			// oxlint-disable-next-line ogygia/no-silent-failures -- a folder that cannot be read adds nothing to the walk
		} catch {
			continue;
		}
		for (const e of entries) {
			if (e.isDirectory()) stack.push(path.join(d, e.name));
			else if (e.name.endsWith('.svx')) return true;
		}
	}
	return false;
}

// ── keys ─────────────────────────────────────────────────────────────────────
// Mint one Ed25519 caller pair for fragment-federation signing, in EXACTLY the format
// `sign`/`verify` consume (base64 PKCS8 DER private, base64 SPKI DER public) — the openssl
// flag maze (`-outform DER | base64`, `-pubout`) is where wrong keys and confusing 401s
// come from. Env lines go to STDOUT (redirectable, e.g. `>> keys.env`); guidance goes to
// STDERR so redirection captures ONLY secrets. Never writes a file.
const ENV_NAME_RE = /[^A-Z0-9]+/g;
const ENV_TRIM_RE = /^_|_$/g;
function keys_mint(): void {
	const raw = argv[1] && !argv[1].startsWith('-') ? argv[1] : 'ogygia';
	const name = raw.toUpperCase().replace(ENV_NAME_RE, '_').replace(ENV_TRIM_RE, '') || 'OGYGIA';
	const { publicKey, privateKey } = generateKeyPairSync('ed25519');
	const signing = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
	const public_key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
	stdout.write(`export ${name}_SIGNING_KEY=${signing}
export ${name}_PUBLIC_KEY=${public_key}
`);
	process.stderr.write(`
${ok('✓')} minted an Ed25519 pair for caller ${strong(name)}
  ${dim('SIGNING (private)')} — stays with this app; pass it as ${accent('federate({ key })')}
  ${dim('PUBLIC')} — give to every app it talks to; list it as ${accent('federate({ peers: { <name>: { key } } })')}
  keep the private key in your secret store — never commit it
`);
}

// ── fragments ────────────────────────────────────────────────────────────────
// Typed stubs for an MFE's widget catalog. Fetches the UNSIGNED `__catalog` manifest and emits
// a stub whose name union pins the consumable widgets; `--check` diffs the LIVE catalog against
// a committed stub in CI, so a renamed/removed widget fails the build instead of 404ing in prod.
function fragments_stub_source(
	origin: string,
	names: string[],
	widgets?: Record<string, { props?: string[] }>
): string {
	const union = names.length ? names.map((n) => JSON.stringify(n)).join(' | ') : 'never';
	// per-widget PROP types when the catalog declared them (`{ props: ['org'], make }`) — the
	// stub then types the whole call: `widget('kpis', { org })`, prop names checked.
	const props_iface = names
		.map((n) => {
			const props = widgets?.[n]?.props ?? [];
			const shape = props.length
				? `{ ${props.map((p) => `${JSON.stringify(p)}?: string`).join('; ')} }`
				: 'Record<string, string>';
			return `\t${JSON.stringify(n)}: ${shape};`;
		})
		.join('\n');
	return `// generated by \`npx ogygia fragments ${origin}\` — do not edit
export type WidgetName = ${union};
export const WIDGET_NAMES = ${JSON.stringify(names)} as const;
export interface WidgetProps {
${props_iface}
}
`;
}
async function fragments_stub(): Promise<void> {
	const origin = argv[1];
	if (!origin || origin.startsWith('-'))
		die('usage: npx ogygia fragments <origin> [--out <file>] [--check <file>]');
	const flag_val = (name: string) => {
		const i = argv.indexOf(name);
		return i >= 0 ? argv[i + 1] : undefined;
	};
	const out = flag_val('--out');
	const check = flag_val('--check');
	const u = new URL('/og/fragment/__catalog', origin);
	let names: string[];
	let widgets: Record<string, { props?: string[] }> | undefined;
	try {
		const res = await fetch(u, { signal: AbortSignal.timeout(10_000) });
		if (!res.ok) die(`catalog at ${u.href} answered ${res.status}`);
		const doc = (await res.json()) as { names?: unknown; widgets?: unknown };
		if (!Array.isArray(doc.names) || !doc.names.every((n) => typeof n === 'string'))
			die(`catalog at ${u.href} did not answer { names: string[] }`);
		names = doc.names;
		widgets = doc.widgets as typeof widgets;
	} catch (e) {
		die(e instanceof Error ? e.message : String(e));
	}
	const source = fragments_stub_source(origin, names, widgets);
	if (check) {
		const existing = existsSync(check) ? readFileSync(check, 'utf8') : null;
		if (existing === null) die(`--check: ${check} does not exist (generate it with --out first)`);
		if (existing !== source) {
			stdout.write(`${bad('✗')} widget catalog DRIFTED from ${check}
  live:      ${names.join(', ') || '(empty)'}
  regenerate: ${accent(`npx ogygia fragments ${origin} --out ${check}`)}
`);
			process.exit(1);
		}
		stdout.write(`${ok('✓')} widget catalog matches ${check} (${names.length} widget(s))\n`);
		return;
	}
	if (out) {
		writeFileSync(out, source);
		stdout.write(`${ok('✓')} wrote ${out} (${names.length} widget(s))\n`);
	} else {
		stdout.write(source);
	}
}

// ── dispatch ─────────────────────────────────────────────────────────────────
if (command === 'fragments') {
	fragments_stub().catch((err) => die(err?.message ?? String(err)));
} else if (command === 'perf' || command === 'bisect') {
	// `./perf/cli.js` is a sibling in dist (library-built), loaded on demand like mcp
	import(new URL('./perf/cli.js', import.meta.url).href)
		.then((m) =>
			(
				m as {
					runPerf: (a: string[]) => Promise<number>;
					runBisect: (a: string[]) => Promise<number>;
				}
			)[command === 'perf' ? 'runPerf' : 'runBisect'](argv.slice(1))
		)
		.then((code) => process.exit(code))
		.catch((err) => die(err?.message ?? String(err)));
} else if (command === 'keys') {
	keys_mint();
} else if (command === 'mcp') {
	// `./mcp.js` is a sibling in dist (its own library-built module, NOT bundled into this CLI — the
	// computed URL keeps rolldown from inlining the whole compiler here). It imports the compiler at
	// runtime and runs the stdio server until stdin closes.
	import(new URL('./mcp.js', import.meta.url).href)
		.then((m) => (m as { runMcp: () => Promise<void> }).runMcp())
		.catch((err) => die(err?.message ?? String(err)));
} else if (command === 'ai') {
	ai_install().catch((err) => die(err?.message ?? String(err)));
} else if (command === 'site') {
	site_init().catch((err) => die(err?.message ?? String(err)));
} else {
	run().catch((err) => die(err?.message ?? String(err)));
}
