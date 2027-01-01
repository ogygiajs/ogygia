import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Compiler, Program, CompileCtx, normalize_import_keys } from '../src/index.ts';
import type { ModuleGraph } from '../src/driver.ts';
import { partial_ctx_init } from './_compile-ctx.ts';
import { dedent } from '@ogygia/core/contract';

const MISSED_HEAD_RE = /island_marks_missed[\s\S]*head[\s\S]*Meta\.svelte/;
const MISSED_PAGE_RE = /island_marks_missed[\s\S]*page[\s\S]*Reader\.svelte/;
const SHIM = '/shims/app-state.js';
const HEAD_CODE =
	"import * as $ from 'svelte/internal/client';\n$.head('1lj1c2h', ($$anchor) => {});";

const roots: string[] = [];
afterEach(() => {
	for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

/** A prescanned app whose one island imports nothing the walk can see; returns its compiler and
 *  the island's file. */
function app(router = false): { compiler: Compiler; island: string; root: string } {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-marks-missed-')));
	roots.push(root);
	const files: Record<string, string> = {
		'src/routes/+layout.ts': 'export const csr = false;\n',
		'src/routes/+page.svelte': `${dedent`
			<script>
				import Island from '$lib/Island.svelte' with { wake: 'load' };
			</script>
			<Island />
		`}\n`,
		'src/lib/Island.svelte': '<p>island</p>\n'
	};
	for (const [rel, src] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
		fs.writeFileSync(path.join(root, rel), src);
	}
	const profiler = {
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
	};
	const compiler = new Compiler(
		new Program({ forms: false, router }),
		profiler,
		new CompileCtx(
			partial_ctx_init({
				root,
				base: '/',
				libDir: path.join(root, 'src/lib'),
				is_dev: false,
				id_salt: '',
				visibleMargin: '0px',
				presets: {},
				import_keys: normalize_import_keys(undefined),
				resolve_alias: [],
				pkg_root: '/nowhere/ogygia',
				app_shims: { '$app/state': SHIM, '$app/environment': '/shims/app-environment.js' }
			})
		)
	);
	compiler.prescan();
	return { compiler, island: path.join(root, 'src/lib/Island.svelte'), root };
}

/** The bundler's finished graph: each module's imports and compiled code. */
function graph(modules: Record<string, { imports?: string[]; code?: string }>): ModuleGraph {
	return {
		getModuleIds: () => Object.keys(modules),
		getModuleInfo: (id) => {
			const m = modules[id];
			return m
				? { importedIds: m.imports ?? [], dynamicallyImportedIds: [], code: m.code ?? '' }
				: null;
		}
	};
}

describe('the client build checks the marks against what island code reached', () => {
	test('an import a plugin wrote, to a component that renders <svelte:head>, stops the build', () => {
		const { compiler, island, root } = app();
		expect(compiler.program.runtime_marks.head).toBe(false);
		const meta = path.join(root, 'src/lib/Meta.svelte');
		expect(() =>
			compiler.check_island_marks(
				graph({
					[island]: { imports: [meta] },
					[meta]: { code: HEAD_CODE }
				})
			)
		).toThrow(MISSED_HEAD_RE);
	});

	test('a renamed import of head stops the build; a code sample that spells it does not', () => {
		const { compiler, island, root } = app();
		const meta = path.join(root, 'src/lib/Meta.svelte');
		const sample = path.join(root, 'src/lib/Sample.svelte');
		expect(() =>
			compiler.check_island_marks(
				graph({
					[island]: { imports: [sample] },
					[sample]: {
						code: dedent`
							import * as $ from 'svelte/internal/client';
							const text = "$.head('x', () => {})";
							$.template(text);
						`
					}
				})
			)
		).not.toThrow();
		expect(() =>
			compiler.check_island_marks(
				graph({
					[island]: { imports: [meta] },
					[meta]: { code: "import { head as h } from 'svelte/internal/client';\nh('x', () => {});" }
				})
			)
		).toThrow(MISSED_HEAD_RE);
	});

	test('an import a plugin wrote, to a module that reads the page, stops the build', () => {
		const { compiler, island, root } = app();
		expect(compiler.program.runtime_marks.page).toBe(false);
		const reader = path.join(root, 'src/lib/Reader.svelte');
		expect(() =>
			compiler.check_island_marks(
				graph({ [island]: { imports: [reader] }, [reader]: { imports: [SHIM] }, [SHIM]: {} })
			)
		).toThrow(MISSED_PAGE_RE);
	});

	test('island code that needs neither passes; Svelte, Kit, the shims and page-free reads are not island code', () => {
		const { compiler, island, root } = app();
		const helper = path.join(root, 'src/lib/helper.ts');
		const svelte = `${root}/node_modules/svelte/src/internal/client/dom/blocks/svelte-head.js`;
		const kit = `${root}/node_modules/@sveltejs/kit/src/runtime/app/environment/index.js`;
		expect(() =>
			compiler.check_island_marks(
				graph({
					[island]: { imports: [helper, svelte, kit, '/shims/app-environment.js'] },
					[helper]: { code: 'export const n = 1;' },
					[svelte]: { code: HEAD_CODE },
					[kit]: { imports: [SHIM] },
					'/shims/app-environment.js': { imports: [SHIM] }
				})
			)
		).not.toThrow();
	});

	test("an island importing Kit's own $app/state (not its shim) reads the page", () => {
		const { compiler, island, root } = app();
		const kit = `${root}/node_modules/@sveltejs/kit/src/runtime/app/state/index.js`;
		expect(() => compiler.check_island_marks(graph({ [island]: { imports: [kit] } }))).toThrow(
			/island_marks_missed[\s\S]*page/
		);
	});

	test.each([
		['forms', 'forms.js', true],
		['navigation', 'navigation.js', true],
		['stores', 'stores.js', true],
		['state', 'state/index.js', true],
		['environment', 'environment/index.js', false],
		['paths', 'paths/index.js', false],
		['env/public', 'env/public/index.js', false]
	])(
		"an island importing Kit's own $app/%s stops the build exactly when it reads the page",
		(_, file, reads) => {
			const { compiler, island, root } = app();
			const kit = `${root}/node_modules/@sveltejs/kit/src/runtime/app/${file}`;
			const check = () => compiler.check_island_marks(graph({ [island]: { imports: [kit] } }));
			if (reads) expect(check).toThrow(/island_marks_missed[\s\S]*page/);
			else expect(check).not.toThrow();
		}
	);

	test('a build whose marks ship head and page checks nothing', () => {
		const { compiler, island, root } = app(true);
		compiler.program.runtime_marks.page = true;
		const meta = path.join(root, 'src/lib/Meta.svelte');
		expect(() =>
			compiler.check_island_marks(
				graph({
					[island]: { imports: [meta, SHIM] },
					[meta]: { code: HEAD_CODE }
				})
			)
		).not.toThrow();
	});
});
