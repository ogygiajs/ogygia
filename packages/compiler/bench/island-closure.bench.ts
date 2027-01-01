// The island closure walk (src/driver.ts, src/link/island-imports.ts): a client build's prescan,
// which reads every module's imports, then the walk past the package imports through the
// bundler's resolver; and a watch rebuild of the same app by the same compiler.
import path from 'node:path';
import { bench } from '@bench/heisenbench/bench';
import { Compiler, type ModuleGraph } from '../src/driver.ts';
import { module_imports } from '../src/link/island-imports.ts';
import { Program } from '../src/program.ts';
import { CompileCtx, type CompileCtxInit } from '../src/ctx.ts';
import { normalize_import_keys } from '../src/region/transform.ts';
import { memory_fs } from '../src/fs.ts';
import { dedent } from '@ogygia/core/contract';

const ROOT = '/bench-app';
const PKG = `${ROOT}/node_modules/pkg`;
const ISLANDS = 20;
const PAGE_MODULES = 200;
const PKG_MODULES = 30;
const PAGES = `${ROOT}/src/lib/pages.ts`;

function app(pkg = true): Record<string, string> {
	const files: Record<string, string> = {
		[`${ROOT}/src/routes/+layout.ts`]: 'export const csr = false;\n'
	};
	const page: string[] = [];
	for (let i = 0; i < ISLANDS; i++) {
		page.push(`import I${i} from '$lib/I${i}.svelte' with { wake: 'load' };`);
		const p = `p${i % PKG_MODULES}`;
		files[`${ROOT}/src/lib/I${i}.svelte`] = `${dedent`
			<script lang="ts">
			import { m } from './m${i}.ts';
			${pkg ? `import { ${p} } from 'pkg';` : `const ${p} = ${i};`}
			import type { T } from './types.ts';
			let { t }: { t: T } = $props();
			</script>
			<p>{m} {${p}} {t}</p>
		`}\n`;
		files[`${ROOT}/src/lib/m${i}.ts`] = `${dedent`
			import { n } from './n${i}.ts';
			export {} from './side.ts';
			export const m = () => import('./lazy${i}.ts').then((x) => x.v + n);
		`}\n`;
		files[`${ROOT}/src/lib/n${i}.ts`] = `export const n = ${i};\n`;
		files[`${ROOT}/src/lib/lazy${i}.ts`] = `export const v = ${i};\n`;
	}
	files[`${ROOT}/src/lib/side.ts`] = 'console.log(1);\n';
	files[`${ROOT}/src/lib/types.ts`] = 'export type T = number;\n';
	const tags = Array.from({ length: ISLANDS }, (_, i) => `<I${i} t={${i}} />`);
	files[`${ROOT}/src/routes/+page.svelte`] = `${dedent`
		<script>
		${page.join('\n')}
		</script>
		${tags.join('\n')}
	`}\n`;
	for (let i = 0; i < PAGE_MODULES; i++)
		files[`${ROOT}/src/lib/page/x${i}.ts`] = `${dedent`
			import { y } from './x${(i + 1) % PAGE_MODULES}.ts';
			import type { T } from '../types.ts';
			/* import { gone } from './gone${i}.ts'; */
			export const x${i}: T = y + ${i};
		`}\n`;
	const index: string[] = [];
	for (let i = 0; i < PKG_MODULES; i++) {
		index.push(`export { p${i} } from './p${i}.js';`);
		files[`${PKG}/p${i}.js`] = `${dedent`
			import { q } from './q${i % 5}.js';
			export const p${i} = () => q + ${i};
		`}\n`;
	}
	for (let i = 0; i < 5; i++) files[`${PKG}/q${i}.js`] = `export const q = ${i};\n`;
	files[`${PKG}/index.js`] = `${index.join('\n')}\n`;
	return files;
}

function compiler_for(
	files: Record<string, string>,
	more: Partial<CompileCtxInit> = {},
	program = new Program({ forms: true, router: true })
): Compiler {
	const init: Partial<CompileCtxInit> = {
		root: ROOT,
		base: '/',
		libDir: `${ROOT}/src/lib`,
		is_dev: false,
		is_build: true,
		rules: false,
		...more,
		id_salt: '',
		visibleMargin: '0px',
		presets: {},
		import_keys: normalize_import_keys(undefined),
		resolve_alias: [],
		pkg_root: '/nowhere/ogygia',
		app_shims: { '$app/state': '/nowhere/ogygia/shims/app-state.svelte.js' },
		fs: memory_fs(files)
	};
	return new Compiler(
		program,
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
		new CompileCtx(init as CompileCtxInit)
	);
}

function resolve_sync(files: Record<string, string>, spec: string, importer: string) {
	if (spec === 'pkg') return `${PKG}/index.js`;
	if (spec.startsWith('$lib/')) return `${ROOT}/src/lib/${spec.slice(5)}`;
	if (!spec.startsWith('.')) return null;
	const abs = path.resolve(path.dirname(importer), spec);
	return Object.hasOwn(files, abs) ? abs : null;
}

function resolver(files: Record<string, string>) {
	return async (spec: string, importer: string): Promise<string | null> =>
		resolve_sync(files, spec, importer);
}

/** The bundler's finished graph of the app, as the late-join check reads it. */
function bundler_graph(files: Record<string, string>): ModuleGraph {
	const infos = new Map<string, { importedIds: string[]; dynamicallyImportedIds: string[] }>();
	for (const [file, src] of Object.entries(files)) {
		const { all, eager } = module_imports(src, file);
		const ids = (specs: readonly string[]) =>
			specs.flatMap((s) => resolve_sync(files, s, file) ?? []);
		infos.set(file, {
			importedIds: ids(eager),
			dynamicallyImportedIds: ids(all.filter((s) => !eager.includes(s)))
		});
	}
	return { getModuleInfo: (id) => infos.get(id) ?? null };
}

async function client_build(compiler: Compiler, files: Record<string, string>): Promise<number> {
	compiler.start_leg('client', false);
	compiler.prescan();
	await compiler.follow_island_closure(resolver(files));
	return compiler.program.island_graph.size;
}

bench(
	'island closure: a client build of an app of 300 modules, prescan and package walk',
	({ files, compiler }) => client_build(compiler, files),
	{
		setup: () => {
			const files = app();
			return { files, compiler: compiler_for(files) };
		}
	}
);

bench(
	'island closure: a client build of an app with server-router pages, where every module’s imports are read',
	({ files, compiler }) => client_build(compiler, files),
	{
		setup: () => {
			const files = app();
			files[PAGES] = `${dedent`
				import X0 from './page/x0.ts';
				export const pages = { home: X0, lazy: () => import('./page/x1.ts') };
			`}\n`;
			return { files, compiler: compiler_for(files, { page_files: [PAGES] }) };
		}
	}
);

bench(
	'island closure: a rules build’s late-join check, walking the bundler’s graph from the island code',
	({ compiler, graph }) => {
		compiler.check_island_order(graph);
		return compiler.program.island_graph.size;
	},
	{
		setup: async () => {
			const files = app();
			const compiler = compiler_for(files, { rules: true });
			await client_build(compiler, files);
			return { compiler, graph: bundler_graph(files) };
		}
	}
);

bench(
	'island imports: fifty barrels of named re-exports, each read for its imports',
	({ barrels }) => {
		let n = 0;
		for (const [file, src] of barrels) n += module_imports(src, file).all.length;
		return n;
	},
	{
		setup: () => {
			const barrels: [string, string][] = [];
			for (let b = 0; b < 50; b++) {
				const lines = Array.from(
					{ length: 20 },
					(_, i) => `export { v${i}, w${i} as x${i} } from './m${i}.ts';`
				);
				barrels.push([`${ROOT}/src/lib/barrel${b}.ts`, `${lines.join('\n')}\n`]);
			}
			return { barrels };
		}
	}
);

bench(
	'island closure: a watch rebuild of the same app by the same compiler',
	({ files, compiler }) => client_build(compiler, files),
	{
		setup: async () => {
			const files = app();
			const compiler = compiler_for(files);
			await client_build(compiler, files);
			return { files, compiler };
		}
	}
);

/** An island's client code as Svelte compiles it: its runtime by namespace, a few calls on it. */
function compiled_island(i: number, head: boolean): string {
	return `${dedent`
		import * as $ from 'svelte/internal/client';
		import { m } from './m${i}.ts';
		var root = $.from_html('<p> </p>');
		export default function I${i}($$anchor, $$props) {
			${head ? "$.head('h${i}', ($$anchor) => {});" : ''}
			var p = root();
			var text = $.child(p);
			$.template_effect(() => $.set_text(text, \`\${m} \${$$props.t}\`));
			$.append($$anchor, p);
		}
	`}\n`;
}

/** The bundler's finished client graph with each module's code, as the marks check reads it. */
function client_graph(files: Record<string, string>, head_island: number | null): ModuleGraph {
	const graph = bundler_graph(files);
	const ids = Object.keys(files);
	return {
		getModuleIds: () => ids,
		getModuleInfo: (id) => {
			const info = graph.getModuleInfo(id);
			if (!info) return null;
			const island = /\/I(\d+)\.svelte$/.exec(id);
			if (!island) return { ...info, code: files[id] };
			const i = Number(island[1]);
			return { ...info, code: compiled_island(i, i === head_island) };
		}
	};
}

bench(
	'island marks: a client build’s end, every module island code reaches read for Svelte’s head, none calls it',
	({ compiler, graph }) => {
		compiler.check_island_marks(graph);
		return compiler.program.island_graph.size;
	},
	{
		setup: async () => {
			const files = app(false);
			const compiler = compiler_for(files, {}, new Program({ forms: false, router: false }));
			await client_build(compiler, files);
			return { compiler, graph: client_graph(files, null) };
		}
	}
);

bench(
	'island marks: a client build’s end where one island calls Svelte’s head the walk did not mark',
	({ compiler, graph }) => {
		try {
			compiler.check_island_marks(graph);
			return 0;
		} catch (e) {
			return (e as Error).message.length;
		}
	},
	{
		setup: async () => {
			const files = app(false);
			const compiler = compiler_for(files, {}, new Program({ forms: false, router: false }));
			await client_build(compiler, files);
			return { compiler, graph: client_graph(files, 7) };
		}
	}
);
