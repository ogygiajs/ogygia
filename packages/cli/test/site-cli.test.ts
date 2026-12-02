import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';

// Black-box suite for `ogygia site init`. It drives the REAL CLI (the source, run by Node's native
// TS support) against throwaway fixture projects on disk, so it exercises argv parsing, the sv-utils
// config codemods, and the file writes exactly as a user would hit them. No install / no build — we
// assert on exit code, stdout, and the files the scaffolder produced.

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

const created: string[] = [];
afterEach(() => {
	for (const d of created.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A `sv create`-shaped SvelteKit project: config in `svelte.config.js`, plugin-less `vite.config`. */
function svelteConfigProject(extra: Record<string, string> = {}): string {
	return project({
		'package.json': JSON.stringify({
			name: 'fixture',
			type: 'module',
			devDependencies: { '@sveltejs/kit': '^2.70.0', svelte: '^5.0.0', vite: '^8.0.0' }
		}),
		'svelte.config.js': dedent`
			import adapter from '@sveltejs/adapter-node';
			import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

			const config = {
				preprocess: vitePreprocess(),
				kit: { adapter: adapter() }
			};

			export default config;
		`,
		'vite.config.ts': dedent`
			import { sveltekit } from '@sveltejs/kit/vite';
			import { defineConfig } from 'vite';

			export default defineConfig({ plugins: [sveltekit()] });
		`,
		'tsconfig.json': '{ "extends": "./.svelte-kit/tsconfig.json" }',
		...extra
	});
}

/** A project whose svelte/kit config lives in the `sveltekit({ … })` call in `vite.config`. */
function viteConfigProject(extra: Record<string, string> = {}): string {
	return project({
		'package.json': JSON.stringify({
			name: 'fixture',
			type: 'module',
			devDependencies: { '@sveltejs/kit': '^2.70.0', svelte: '^5.0.0', vite: '^8.0.0' }
		}),
		'vite.config.ts': dedent`
			import { sveltekit } from '@sveltejs/kit/vite';
			import { defineConfig } from 'vite';

			export default defineConfig({ plugins: [sveltekit({ adapter: undefined })] });
		`,
		'tsconfig.json': '{ "extends": "./.svelte-kit/tsconfig.json" }',
		...extra
	});
}

function project(files: Record<string, string>): string {
	const dir = mkdtempSync(join(tmpdir(), 'site-cli-'));
	created.push(dir);
	for (const [rel, content] of Object.entries(files)) {
		const abs = join(dir, rel);
		mkdirSync(dirname(abs), { recursive: true });
		writeFileSync(abs, content);
	}
	return dir;
}

function run(dir: string, args: string[]) {
	const res = spawnSync('node', [CLI, 'site', ...args], {
		cwd: dir,
		encoding: 'utf8',
		// non-TTY stdin → confirm() falls to its safe default (never clobbers)
		stdio: ['ignore', 'pipe', 'pipe']
	});
	return { status: res.status, out: (res.stdout ?? '') + (res.stderr ?? '') };
}

const read = (dir: string, rel: string) => readFileSync(join(dir, rel), 'utf8');
const has = (dir: string, rel: string) => existsSync(join(dir, rel));

// ── happy path: the sv-create shape ─────────────────────────────────────────
describe('site init — svelte.config project', () => {
	it('scaffolds the full site and wires configs correctly', () => {
		const dir = svelteConfigProject();
		const { status } = run(dir, ['init', '-y', '--no-install']);
		expect(status).toBe(0);

		// every route + the site + starter content exists
		for (const f of [
			'src/lib/docs.server.ts',
			'src/lib/docs.remote.ts',
			'src/content/docs/introduction.svx',
			'src/content/docs/getting-started.svx',
			'src/routes/+layout.svelte',
			'src/routes/+layout.ts',
			'src/routes/+page.svelte',
			'src/routes/+error.svelte',
			'src/routes/[...slug]/+page.server.ts',
			'src/routes/[...slug]/+page.svelte',
			'src/routes/[...slug].md/+server.ts',
			'src/routes/search.json/+server.ts',
			'src/routes/sitemap.xml/+server.ts',
			'src/routes/llms.txt/+server.ts',
			'src/routes/search/+page.server.ts',
			'src/routes/search/+page.svelte'
		]) {
			expect(has(dir, f), `missing ${f}`).toBe(true);
		}

		// svelte.config: preprocess MERGED (not clobbered), extensions + async added
		const sc = read(dir, 'svelte.config.js');
		expect(sc).toMatch(/preprocess:\s*\[vitePreprocess\(\),\s*\.\.\.preprocess\(\)\]/);
		expect(sc).toMatch(/extensions:\s*extensions\(\)/);
		expect(sc).toMatch(/import \{ preprocess, extensions \} from ['"]@ogygia\/content\/vite['"]/);
		expect(sc).toMatch(/compilerOptions:[\s\S]*experimental:[\s\S]*async:\s*true/);
		expect(sc).toContain('adapter()'); // the user's adapter survived

		// vite.config: ogygia() then content() beside it, but NO args added to sveltekit() (that would
		// drop async)
		const vc = read(dir, 'vite.config.ts');
		expect(vc).toMatch(/ogygia\(\),\s*content\(\{\s*markdown:[^)]*\),\s*sveltekit\(\)/);
		expect(vc).toMatch(/import \{ content \} from ['"]@ogygia\/content\/vite['"]/);
		expect(vc).toMatch(/sveltekit\(\)/);
		// the content package is a dependency next to ogygia
		expect(JSON.parse(read(dir, 'package.json')).dependencies).toHaveProperty('@ogygia/content');

		// the layout mounts the docs shell at the root base
		expect(read(dir, 'src/routes/+layout.svelte')).toMatch(
			/<DocsShell meta=\{shell\} base="" title="Docs">/
		);
		// hooks wired
		expect(read(dir, 'src/hooks.server.ts')).toContain('ogygia.handle()');
	});

	it('every generated file that reads the site names it by what it imports', () => {
		const dir = svelteConfigProject();
		expect(run(dir, ['init', '-y', '--no-install']).status).toBe(0);
		// the no-JS search page queries the site it imports (`docs`), never an unbound `site`
		expect(read(dir, 'src/routes/search/+page.server.ts')).toMatch(
			/import \{ docs \} from '\$lib\/docs\.server';[\s\S]*await docs\.search\(q\)/
		);
		for (const f of [
			'src/routes/[...slug]/+page.server.ts',
			'src/routes/[...slug].md/+server.ts',
			'src/routes/search.json/+server.ts',
			'src/routes/sitemap.xml/+server.ts',
			'src/routes/llms.txt/+server.ts',
			'src/routes/search/+page.server.ts'
		]) {
			const src = read(dir, f);
			expect(src, f).toContain("import { docs } from '$lib/docs.server';");
			expect(src, f).not.toMatch(/\bsite\.\w/);
		}
	});

	it('components read the site only through its remote functions, never the server-only file', () => {
		const dir = svelteConfigProject();
		expect(run(dir, ['init', '-y', '--no-install']).status).toBe(0);
		expect(read(dir, 'src/lib/docs.remote.ts')).toMatch(
			/import \{ docs \} from '\.\/docs\.server';[\s\S]*export const \{ nav, meta, page \} = remotes\(docs\);/
		);
		for (const f of [
			'src/routes/+layout.svelte',
			'src/routes/+page.svelte',
			'src/routes/[...slug]/+page.svelte'
		]) {
			const src = read(dir, f);
			expect(src, f).toMatch(/from '\$lib\/docs\.remote';/);
			expect(src, f).not.toContain('docs.server');
		}
		expect(read(dir, 'src/routes/+layout.svelte')).toContain(
			'<DocsShell meta={shell} base="" title="Docs">'
		);
	});

	it('turns on remote functions under kit in svelte.config', () => {
		const dir = svelteConfigProject();
		expect(run(dir, ['init', '-y', '--no-install']).status).toBe(0);
		expect(read(dir, 'svelte.config.js')).toMatch(
			/kit:\s*\{[\s\S]*experimental:\s*\{\s*remoteFunctions:\s*true\s*\}/
		);
	});
});

// ── the vite.config (sveltekit({...})) shape ────────────────────────────────
describe('site init — vite.config project', () => {
	it('routes svelte options into the sveltekit() call', () => {
		const dir = viteConfigProject();
		const { status } = run(dir, ['init', '-y', '--no-install']);
		expect(status).toBe(0);
		const vc = read(dir, 'vite.config.ts');
		// extensions/preprocess/compilerOptions land inside sveltekit({ … }) here
		expect(vc).toMatch(/extensions:\s*extensions\(\)/);
		expect(vc).toMatch(/\.\.\.preprocess\(\)/);
		expect(vc).toMatch(/async:\s*true/);
		expect(vc).toMatch(/experimental:\s*\{\s*remoteFunctions:\s*true\s*\}/);
	});
});

// ── layout safety ───────────────────────────────────────────────────────────
describe('site init — existing layout', () => {
	const CUSTOM = `${dedent`
		<script>/* my precious layout */</script>
		<slot />
	`}\n`;

	it('never clobbers an existing layout without --force (and says why)', () => {
		const dir = svelteConfigProject({ 'src/routes/+layout.svelte': CUSTOM });
		const { status, out } = run(dir, ['init', '-y', '--no-install']);
		expect(status).toBe(1);
		expect(out).toMatch(/already exists/);
		expect(out).toContain('--force');
		// the file is untouched
		expect(read(dir, 'src/routes/+layout.svelte')).toBe(CUSTOM);
	});

	it('overwrites the layout with --force', () => {
		const dir = svelteConfigProject({ 'src/routes/+layout.svelte': CUSTOM });
		const { status } = run(dir, ['init', '--force', '--no-install']);
		expect(status).toBe(0);
		expect(read(dir, 'src/routes/+layout.svelte')).toContain('<DocsShell meta={shell}');
	});

	it('recognises an existing ogygia shell as redeemable and keeps it (no --force needed)', () => {
		const shell = dedent`
			<script lang="ts">
				import DocsShell from '@ogygia/content/docs-shell';
				import { site } from '$lib/docs';
				let { children } = $props();
			</script>

			<DocsShell {site} base="" title="My Edited Title">{@render children()}</DocsShell>
		`;
		const dir = svelteConfigProject({ 'src/routes/+layout.svelte': shell });
		const { status, out } = run(dir, ['init', '-y', '--no-install']);
		expect(status).toBe(0);
		expect(out).toMatch(/ogygia shell, kept/);
		// the user's edits to their shell layout survive untouched
		expect(read(dir, 'src/routes/+layout.svelte')).toBe(shell);
	});
});

// ── custom + invalid --layout ────────────────────────────────────────────────
describe('site init — --layout', () => {
	it('mounts under a nested layout dir with the right base', () => {
		const dir = svelteConfigProject();
		const { status } = run(dir, [
			'init',
			'--layout',
			'src/routes/docs/+layout.svelte',
			'-y',
			'--no-install'
		]);
		expect(status).toBe(0);
		expect(has(dir, 'src/routes/docs/+layout.svelte')).toBe(true);
		expect(has(dir, 'src/routes/docs/[...slug]/+page.svelte')).toBe(true);
		expect(has(dir, 'src/routes/docs/search.json/+server.ts')).toBe(true);
		expect(read(dir, 'src/routes/docs/+layout.svelte')).toContain('base="/docs"');
		expect(read(dir, 'src/lib/docs.server.ts')).toMatch(
			/site\(\{[\s\S]*prevNext: 'graph',\n\tbase: '\/docs',\n\tdata: \{/
		);
		expect(read(dir, 'src/routes/docs/sitemap.xml/+server.ts')).toContain('docs.emit.sitemap();');
		expect(read(dir, 'src/routes/docs/search.json/+server.ts')).toContain('docs.emit.search();');
		expect(read(dir, 'src/routes/docs/search/+page.server.ts')).toContain('docs.search(q)');
		expect(read(dir, 'src/routes/docs/+page.svelte')).toContain('await nav();');
	});

	it('rejects a --layout outside src/routes', () => {
		const dir = svelteConfigProject();
		const { status, out } = run(dir, [
			'init',
			'--layout',
			'src/+layout.svelte',
			'-y',
			'--no-install'
		]);
		expect(status).toBe(1);
		expect(out).toMatch(/must be a \+layout\.svelte under src\/routes/);
	});

	it('rejects a --layout that is not a +layout.svelte', () => {
		const dir = svelteConfigProject();
		const { status } = run(dir, [
			'init',
			'--layout',
			'src/routes/+page.svelte',
			'-y',
			'--no-install'
		]);
		expect(status).toBe(1);
	});
});

// ── bad invocations ──────────────────────────────────────────────────────────
describe('site init — guards', () => {
	it('errors when not a SvelteKit project', () => {
		const dir = project({ 'package.json': JSON.stringify({ name: 'x', type: 'module' }) });
		const { status, out } = run(dir, ['init', '-y', '--no-install']);
		expect(status).toBe(1);
		expect(out).toMatch(/SvelteKit/);
	});

	it('errors when there is no vite config', () => {
		const dir = project({
			'package.json': JSON.stringify({
				name: 'x',
				type: 'module',
				devDependencies: { '@sveltejs/kit': '^2.70.0' }
			})
		});
		const { status, out } = run(dir, ['init', '-y', '--no-install']);
		expect(status).toBe(1);
		expect(out).toMatch(/vite\.config/);
	});

	it('prints usage for `site` with no subcommand', () => {
		const dir = svelteConfigProject();
		const res = spawnSync('node', [CLI, 'site'], { cwd: dir, encoding: 'utf8' });
		expect(res.status).toBe(0);
		expect(res.stdout).toMatch(/site init/);
	});
});

// ── idempotency + content preservation ───────────────────────────────────────
describe('site init — re-runs', () => {
	it('is idempotent: a second run keeps existing files', () => {
		const dir = svelteConfigProject();
		expect(run(dir, ['init', '-y', '--no-install']).status).toBe(0);
		const layoutBefore = read(dir, 'src/routes/+layout.svelte');

		const { status, out } = run(dir, ['init', '-y', '--no-install']);
		expect(status).toBe(0);
		expect(out).toMatch(/kept/); // existing files reported as kept, not rewritten
		expect(read(dir, 'src/routes/+layout.svelte')).toBe(layoutBefore);
	});

	it('a second run wires the markdown preprocessor and extensions once, in either config shape', () => {
		const arrays = svelteConfigProject({
			'svelte.config.js': dedent`
				import adapter from '@sveltejs/adapter-node';
				import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

				export default {
					extensions: ['.svelte'],
					preprocess: [vitePreprocess()],
					kit: { adapter: adapter() }
				};
			`
		});
		for (const [dir, file] of [
			[svelteConfigProject(), 'svelte.config.js'],
			[arrays, 'svelte.config.js'],
			[viteConfigProject(), 'vite.config.ts']
		] as const) {
			expect(run(dir, ['init', '-y', '--no-install']).status).toBe(0);
			expect(run(dir, ['init', '-y', '--no-install']).status).toBe(0);
			const config = read(dir, file);
			expect(config.match(/\.\.\.preprocess\(\)/g), file).toHaveLength(1);
			expect(config.match(/extensions\(\)/g), file).toHaveLength(1);
		}
	});

	it('over a site scaffolded before docs.server.ts, writes no second site and says how to move', () => {
		const old_site = `${dedent`
			import { content, outline, site } from '@ogygia/content';
			const guides = content({ loader: import.meta.og.loader.markdown('../content/docs') });
			export const docs = site({ outline: outline([{ label: 'Docs', items: guides }]) });
		`}\n`;
		const old_load = `${dedent`
			import { docs } from '$lib/docs';
			export const load = docs.load;
		`}\n`;
		const older: Record<string, string>[] = [
			{ 'src/lib/docs.ts': old_site, 'src/routes/[...slug]/+page.ts': old_load },
			{ 'src/routes/[...slug]/+page.ts': old_load }
		];
		for (const files of older) {
			const dir = svelteConfigProject(files);
			const { status, out } = run(dir, ['init', '-y', '--no-install']);
			expect(status).toBe(0);
			for (const f of [
				'src/lib/docs.server.ts',
				'src/lib/docs.remote.ts',
				'src/routes/[...slug]/+page.server.ts'
			])
				expect(has(dir, f), f).toBe(false);
			for (const [f, text] of Object.entries(files)) expect(read(dir, f)).toBe(text);
			expect(out).toMatch(/docs\.server\.ts[\s\S]*docs\.remote\.ts/);
			expect(out).toContain('https://ogygiajs.dev/docs/cli/commands#site-init');
		}
	});

	it('writes a placeholder origin for the sitemap and llms.txt, and says to change it', () => {
		const dir = svelteConfigProject();
		const { status, out } = run(dir, ['init', '-y', '--no-install']);
		expect(status).toBe(0);
		expect(read(dir, 'src/lib/docs.server.ts')).toMatch(/origin: 'https:\/\/example\.com'/);
		expect(out).toMatch(/origin[\s\S]*src\/lib\/docs\.server\.ts/);
	});

	it('takes the origin from kit.prerender.origin when the config sets one', () => {
		const dir = svelteConfigProject({
			'svelte.config.js': dedent`
				import adapter from '@sveltejs/adapter-node';

				export default {
					kit: { adapter: adapter(), prerender: { origin: 'https://docs.example.org' } }
				};
			`
		});
		const { status, out } = run(dir, ['init', '-y', '--no-install']);
		expect(status).toBe(0);
		expect(read(dir, 'src/lib/docs.server.ts')).toMatch(/origin: 'https:\/\/docs\.example\.org'/);
		expect(out).not.toMatch(/change[^\n]*origin/i);
	});

	it('keeps the user’s own content instead of writing starter pages', () => {
		const mine = `${dedent`
			---
			title: Mine
			---

			# Mine
		`}\n`;
		const dir = svelteConfigProject({ 'src/content/docs/mine.svx': mine });
		const { status } = run(dir, ['init', '-y', '--no-install']);
		expect(status).toBe(0);
		expect(has(dir, 'src/content/docs/introduction.svx')).toBe(false); // starter skipped
		expect(read(dir, 'src/content/docs/mine.svx')).toBe(mine); // author page untouched
	});
});
