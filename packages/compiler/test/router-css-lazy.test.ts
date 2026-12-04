// A SERVER-ROUTER PAGE IMPORTED WITH `import()` HAS ITS CSS (#2421). The
// router CSS registry was made from the static imports of the router's page modules only, so a page
// a page module imports with `import()` rendered unstyled. Its CSS is registered without loading it
// at router start.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { Compiler } from '../src/driver.ts';
import { Program } from '../src/program.ts';
import { CompileCtx } from '../src/ctx.ts';
import { normalize_import_keys } from '../src/region/transform.ts';
import { partial_ctx_init } from './_compile-ctx.ts';
import { dedent } from '@ogygia/core/contract';

const PAGE_SPEC = '@ogygia/router';
const ROUTER_CSS = '\0ogygia:server/router-css';

let root = '';
afterEach(() => rmSync(root, { recursive: true, force: true }));
const write = (rel: string, text: string) => {
	mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
	writeFileSync(path.join(root, rel), text);
};

const compiler_for = (mode: 'dev' | 'build') =>
	new Compiler(
		new Program({ forms: true, router: true }),
		{
			prof: {
				transformMs: 0,
				transformN: 0,
				transformHit: 0,
				prescanMs: 0,
				macroMs: 0,
				macroN: 0,
				resolveMs: 0,
				loadMs: 0
			},
			P: false,
			outHash: new Map<string, number>()
		},
		new CompileCtx(
			partial_ctx_init({
				root,
				base: '/',
				libDir: `${root}/src/lib`,
				is_dev: mode === 'dev',
				is_build: mode === 'build',
				id_salt: '',
				visibleMargin: '0px',
				presets: {},
				import_keys: normalize_import_keys(undefined),
				resolve_alias: [],
				pkg_root: '/nowhere/ogygia',
				runtime_dir: '/nowhere/ogygia/runtime',
				app_shims: {},
				page_importers: [PAGE_SPEC]
			})
		)
	);

function app() {
	root = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-rcss-lazy-')));
	write('package.json', JSON.stringify({ name: 'app', type: 'module' }));
	write('src/routes/+page.svelte', '<h1>page</h1>\n');
	write(
		'src/lib/Home.svelte',
		'<p class="home">home</p>\n<style>.home { color: olive; }</style>\n'
	);
	write(
		'src/lib/Admin.svelte',
		'<p class="admin">admin</p>\n<style>.admin { color: teal; }</style>\n'
	);
	write(
		'src/lib/pages.ts',
		dedent`
			import { page } from '${PAGE_SPEC}';
			import Home from './Home.svelte';
			const { default: Admin } = await import('./Admin.svelte');
			export const pages = [page('/', Home), page('/admin', Admin)];
		`
	);
}

const emit = async (compiler: Compiler) => {
	const out = await compiler.emit(ROUTER_CSS, { ssr: true, universalHooks: null });
	return typeof out === 'string' ? out : (out as { code: string }).code;
};

test("dev: a router page a page module imports lazily has its CSS in the router CSS registry, beside the static page's", async () => {
	app();
	const compiler = compiler_for('dev');
	compiler.prescan();
	const code = await emit(compiler);
	expect({ home: code.includes('olive'), admin: code.includes('teal') }).toEqual({
		home: true,
		admin: true
	});
	expect(code).not.toMatch(/\bimport\s*\(?\s*["'][^"']*Admin\.svelte/);
});
