// A HOLE PAYS THE PAGE LOOKUP ONLY WHEN ITS TREE READS `page.data` (link/relocations.ts,
// server/render-page.ts): the server manifest's placeholder is patched, once the graph is complete,
// with each server island's answer over its component's static AND dynamic imports.
import { describe, test, expect } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CompileCtx, Compiler, Program, normalize_import_keys } from '../src/index.ts';
import { partial_ctx_init } from './_compile-ctx.ts';
import { code_fn } from './_code-fn.ts';
import { page_read_report } from '../src/link/build-output.ts';
import type { KitModules, PageReadAnswers } from '../src/link/page-read-answers.ts';

/** Kit's modules as an app's server build resolves `$app/state` and `$app/stores`. */
const KIT: KitModules = {
	pages: new Set([
		'/app/node_modules/@sveltejs/kit/src/runtime/app/state/index.js',
		'/app/node_modules/@sveltejs/kit/src/runtime/app/stores.js'
	]),
	runtime: '/app/node_modules/@sveltejs/kit/src/runtime/'
};

// the manifest's placeholder as the server manifest emits it (a string literal no bundler folds)
const PLACEHOLDER =
	'(() => { try { return JSON.parse("__OGYGIA_PAGE_DATA_READS__"); } catch { return null; } })()';
/** The value the patched placeholder evaluates to. */
const value_of = (code: string): unknown => code_fn(`return ${code};`)();

/** A compiler with these holes, and a seed-shaping plugin answering `reads` (null: no plugin). */
function compiler_with(
	holes: Record<string, string>,
	reads: Record<string, Set<string> | 'unknown'> | null,
	routed: ReadonlySet<string> = new Set()
) {
	const program = new Program({ forms: true, router: true });
	for (const [iid, component] of Object.entries(holes)) {
		const vp = `\0ogygia:region/entry/${iid}`;
		program.by_id.set(iid, vp);
		program.registry.set(vp, { server: true, componentPath: component } as never);
	}
	const plugin = reads && {
		module() {},
		keys: (id: string) => reads[id] ?? null,
		server: (id: string) => {
			const k = reads[id];
			if (k === undefined) return null;
			return k === 'unknown' ? 'unknown' : k.size > 0 || routed.has(id);
		},
		server_keys: (id: string) => reads[id] ?? null,
		why: (id: string) =>
			reads[id] === 'unknown' ? { why: '`page.data` is spread', line: 7 } : null
	};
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
	const ctx = new CompileCtx(
		partial_ctx_init({
			root: '/app',
			presets: {},
			import_keys: normalize_import_keys(undefined),
			resolve_alias: [],
			page_reads: plugin
		})
	);
	return new Compiler(program, profiler, ctx);
}

describe('the page-data reads relocation', () => {
	const graph: Record<string, { importedIds: string[]; dynamicallyImportedIds: string[] }> = {
		'/app/Header.svelte': {
			importedIds: ['/app/Nav.svelte'],
			dynamicallyImportedIds: ['/app/blocks/Promo.svelte']
		},
		'/app/Nav.svelte': { importedIds: ['/app/util.ts'], dynamicallyImportedIds: [] },
		'/app/util.ts': { importedIds: [], dynamicallyImportedIds: [] },
		'/app/blocks/Promo.svelte': { importedIds: [], dynamicallyImportedIds: [] },
		'/app/Footer.svelte': {
			importedIds: ['/app/util.ts', '/app/Url.svelte'],
			dynamicallyImportedIds: []
		},
		'/app/Url.svelte': { importedIds: ['/app/Footer.svelte'], dynamicallyImportedIds: [] }
	};
	const info = (id: string) => graph[id] ?? null;
	const ids = () => Object.keys(graph);
	const bundle = {
		graph: info,
		module_ids: ids,
		rendered: () => true,
		chunk_file: 'manifest.js',
		file_name: String,
		facade_file: () => undefined
	};
	const server_leg = () => ({
		server: true,
		relocated: new Map<string, number>(),
		late_server_regions: new Map<string, string>(),
		page_reads: null as PageReadAnswers | null,
		kit: KIT
	});

	test('a reader anywhere in the tree (a dynamic import too) → the keys it reads; none (a cycle too) → false', () => {
		const c = compiler_with(
			{ aaaaaaaaaaaa: '/app/Header.svelte', bbbbbbbbbbbb: '/app/Footer.svelte' },
			// Promo reads a key; Url reads the page but only its url (an empty key set)
			{ '/app/blocks/Promo.svelte': new Set(['_locale']), '/app/Url.svelte': new Set() }
		);
		const out = c.relocate(PLACEHOLDER, server_leg(), bundle);
		expect(value_of(out!.code)).toEqual({ aaaaaaaaaaaa: ['_locale'], bbbbbbbbbbbb: false });
	});

	test('a tree that reads page.params or page.route looks up (a render for a page gets them only from its lookup), with no page.data key read', () => {
		const c = compiler_with(
			{ aaaaaaaaaaaa: '/app/Header.svelte', bbbbbbbbbbbb: '/app/Footer.svelte' },
			{ '/app/util.ts': new Set(), '/app/Url.svelte': new Set() },
			new Set(['/app/util.ts'])
		);
		const out = c.relocate(PLACEHOLDER, server_leg(), bundle);
		expect(value_of(out!.code)).toEqual({ aaaaaaaaaaaa: [], bbbbbbbbbbbb: [] });
	});

	test('an unpinnable read (`unknown`) counts; a component the graph does not know looks up', () => {
		const c = compiler_with(
			{ cccccccccccc: '/app/Nav.svelte', dddddddddddd: '/app/Gone.svelte' },
			{ '/app/util.ts': 'unknown' }
		);
		// (a bundler that re-quoted the literal with single quotes)
		const out = c.relocate(PLACEHOLDER.split('"').join("'"), server_leg(), bundle);
		expect(value_of(out!.code)).toEqual({ cccccccccccc: true, dddddddddddd: true });
	});

	test("a bare import of Kit's page state, and an external whose packages reach Kit, read; a plain external does not (#2408)", () => {
		const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-page-data-reads-')));
		try {
			const kit = path.join(dir, 'node_modules', '@sveltejs', 'kit');
			fs.mkdirSync(kit, { recursive: true });
			fs.writeFileSync(path.join(kit, 'package.json'), JSON.stringify({ name: '@sveltejs/kit' }));
			const at = (name: string) => path.join(dir, name).split(path.sep).join('/');
			const c = compiler_with(
				{
					aaaaaaaaaaaa: at('Deep.svelte'),
					bbbbbbbbbbbb: at('Ext.svelte'),
					cccccccccccc: at('Plain.svelte')
				},
				{}
			);
			const left_out = { importedIds: [], dynamicallyImportedIds: [], code: null };
			const graph: Record<
				string,
				{ importedIds: string[]; dynamicallyImportedIds: string[]; code?: string | null }
			> = {
				[at('Deep.svelte')]: {
					importedIds: ['@sveltejs/kit/src/runtime/app/state/index.js'],
					dynamicallyImportedIds: []
				},
				'@sveltejs/kit/src/runtime/app/state/index.js': left_out,
				[at('Ext.svelte')]: { importedIds: ['not-installed'], dynamicallyImportedIds: [] },
				'not-installed': left_out,
				[at('Plain.svelte')]: {
					importedIds: ['node:fs', '@sveltejs/kit'],
					dynamicallyImportedIds: []
				},
				'node:fs': left_out,
				'@sveltejs/kit': left_out
			};
			const out = c.relocate(PLACEHOLDER, server_leg(), {
				...bundle,
				graph: (id: string) => graph[id] ?? null,
				module_ids: () => Object.keys(graph)
			});
			expect(value_of(out!.code)).toEqual({
				aaaaaaaaaaaa: true,
				bbbbbbbbbbbb: true,
				cccccccccccc: false
			});
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("a component is found under the graph's id for it, a query or backslashes included", () => {
		const c = compiler_with({ eeeeeeeeeeee: '/app/Clean.svelte' }, {});
		const quiet = {
			...bundle,
			graph: (id: string) =>
				id === '\\app\\Clean.svelte?v=1' ? { importedIds: [], dynamicallyImportedIds: [] } : null,
			module_ids: () => ['\\app\\Clean.svelte?v=1']
		};
		expect(value_of(c.relocate(PLACEHOLDER, server_leg(), quiet)!.code)).toEqual({
			eeeeeeeeeeee: false
		});
	});

	// #2111: three clones of one commit baked three answers. The bundle lists a component and its
	// style sub-module (`?svelte&type=style`) under one path, in an order that follows the folder.
	test("a hole's answer is its whole file's, whatever order the bundle lists the file's modules in", () => {
		const c = compiler_with(
			{ ffffffffffff: '/app/Hole.svelte' },
			{ '/app/reader.ts': new Set(['x']) }
		);
		const style = '/app/Hole.svelte?svelte&type=style&lang.css';
		const graph: Record<string, { importedIds: string[]; dynamicallyImportedIds: string[] }> = {
			'/app/Hole.svelte': { importedIds: ['/app/reader.ts', style], dynamicallyImportedIds: [] },
			[style]: { importedIds: [], dynamicallyImportedIds: [] },
			'/app/reader.ts': { importedIds: [], dynamicallyImportedIds: [] }
		};
		for (const ids of [Object.keys(graph), Object.keys(graph).reverse()]) {
			const out = c.relocate(PLACEHOLDER, server_leg(), {
				...bundle,
				graph: (id) => graph[id] ?? null,
				module_ids: () => ids
			});
			expect(value_of(out!.code)).toEqual({ ffffffffffff: ['x'] });
		}
	});

	test('the page-data reads value is the same bytes whichever server region registered first (#1433)', () => {
		const reads = { '/app/blocks/Promo.svelte': new Set(['_locale']) };
		const header_first = compiler_with(
			{ aaaaaaaaaaaa: '/app/Header.svelte', bbbbbbbbbbbb: '/app/Footer.svelte' },
			reads
		);
		const footer_first = compiler_with(
			{ bbbbbbbbbbbb: '/app/Footer.svelte', aaaaaaaaaaaa: '/app/Header.svelte' },
			reads
		);
		expect(footer_first.relocate(PLACEHOLDER, server_leg(), bundle)!.code).toBe(
			header_first.relocate(PLACEHOLDER, server_leg(), bundle)!.code
		);
	});

	test('a pinned reader the output dropped reads nothing; an unknown one still reads (the page may leave it by a re-export)', () => {
		const dropped = { ...bundle, rendered: (id: string) => id !== '/app/blocks/Promo.svelte' };
		const pinned = compiler_with(
			{ aaaaaaaaaaaa: '/app/Header.svelte' },
			{ '/app/blocks/Promo.svelte': new Set(['_locale']) }
		);
		expect(value_of(pinned.relocate(PLACEHOLDER, server_leg(), dropped)!.code)).toEqual({
			aaaaaaaaaaaa: false
		});
		const unknown = compiler_with(
			{ aaaaaaaaaaaa: '/app/Header.svelte' },
			{ '/app/blocks/Promo.svelte': 'unknown' }
		);
		expect(value_of(unknown.relocate(PLACEHOLDER, server_leg(), dropped)!.code)).toEqual({
			aaaaaaaaaaaa: true
		});
	});

	test('without a seed-shaping plugin it is unknown: null, so every hole looks up', () => {
		const c = compiler_with({ bbbbbbbbbbbb: '/app/Footer.svelte' }, null);
		const leg = server_leg();
		expect(value_of(c.relocate(PLACEHOLDER, leg, bundle)!.code)).toBeNull();
		expect(leg.page_reads).toBeNull();
	});

	test('a chunk without the placeholder is left alone', () => {
		expect(compiler_with({}, {}).relocate('export {}', server_leg(), bundle)).toBeNull();
	});
});

// A module that imports Kit's page and recorded no keys is a reader seed shaping could not read:
// a `$lib` barrel that re-exports `page`, a `getStores()` call, an `import('$app/state')`. The
// hole looks up, as an island ships all of `page.data` for a reader it saw no keys for.
describe('the page-data relocation: a page reader seed shaping could not read', () => {
	const KIT_STATE = '/app/node_modules/@sveltejs/kit/src/runtime/app/state/index.js';
	const KIT_STORES = '/app/node_modules/@sveltejs/kit/src/runtime/app/stores.js';
	const graph: Record<string, { importedIds: string[]; dynamicallyImportedIds: string[] }> = {
		'/app/Hole.svelte': { importedIds: ['/app/lib/stores.ts'], dynamicallyImportedIds: [] },
		'/app/lib/stores.ts': { importedIds: [KIT_STATE], dynamicallyImportedIds: [] },
		'/app/Stores.svelte': { importedIds: [KIT_STORES], dynamicallyImportedIds: [] },
		'/app/Lazy.svelte': { importedIds: [], dynamicallyImportedIds: [KIT_STATE] },
		'/app/UrlOnly.svelte': { importedIds: [KIT_STATE], dynamicallyImportedIds: [] },
		[KIT_STATE]: { importedIds: [], dynamicallyImportedIds: [] },
		[KIT_STORES]: { importedIds: [], dynamicallyImportedIds: [] }
	};
	const bundle = {
		graph: (id: string) => graph[id] ?? null,
		module_ids: () => Object.keys(graph),
		rendered: () => true,
		chunk_file: 'manifest.js',
		file_name: String,
		facade_file: () => undefined
	};
	const server_leg = () => ({
		server: true,
		relocated: new Map<string, number>(),
		late_server_regions: new Map<string, string>(),
		page_reads: null as PageReadAnswers | null,
		kit: KIT
	});

	test("with Kit's page modules unresolved, every region looks its page up", () => {
		const c = compiler_with({ aaaaaaaaaaaa: '/app/Hole.svelte' }, {});
		const leg = { ...server_leg(), kit: null };
		expect(value_of(c.relocate(PLACEHOLDER, leg, bundle)!.code)).toBeNull();
		expect(leg.page_reads).toBeNull();
	});

	test('a hole reading the page through a $lib re-export looks up page.data', () => {
		const c = compiler_with({ aaaaaaaaaaaa: '/app/Hole.svelte' }, {});
		expect(value_of(c.relocate(PLACEHOLDER, server_leg(), bundle)!.code)).toEqual({
			aaaaaaaaaaaa: true
		});
	});

	test('a hole reading $app/stores, or importing $app/state on demand, looks up page.data', () => {
		const c = compiler_with(
			{ bbbbbbbbbbbb: '/app/Stores.svelte', cccccccccccc: '/app/Lazy.svelte' },
			{}
		);
		expect(value_of(c.relocate(PLACEHOLDER, server_leg(), bundle)!.code)).toEqual({
			bbbbbbbbbbbb: true,
			cccccccccccc: true
		});
	});

	test("Kit's page module importing its own halves is not a reader of the page", () => {
		const KIT_STATE_SERVER = '/app/node_modules/@sveltejs/kit/src/runtime/app/state/server.js';
		const kit_graph: Record<string, { importedIds: string[]; dynamicallyImportedIds: string[] }> = {
			...graph,
			[KIT_STATE]: { importedIds: [KIT_STATE_SERVER], dynamicallyImportedIds: [] },
			[KIT_STATE_SERVER]: { importedIds: [], dynamicallyImportedIds: [] }
		};
		const c = compiler_with(
			{ eeeeeeeeeeee: '/app/UrlOnly.svelte' },
			{ '/app/UrlOnly.svelte': new Set() }
		);
		const out = c.relocate(PLACEHOLDER, server_leg(), {
			...bundle,
			graph: (id) => kit_graph[id] ?? null,
			module_ids: () => Object.keys(kit_graph)
		});
		expect(value_of(out!.code)).toEqual({ eeeeeeeeeeee: false });
	});
});

describe('the page-read report', () => {
	const graph: Record<string, { importedIds: string[]; dynamicallyImportedIds: string[] }> = {
		'/app/src/Header.svelte': {
			importedIds: ['/app/src/lib/nav.ts', '/app/src/lib/fmt.ts'],
			dynamicallyImportedIds: []
		},
		'/app/src/Footer.svelte': {
			importedIds: ['/app/src/lib/store.ts'],
			dynamicallyImportedIds: []
		},
		'/app/src/lib/nav.ts': { importedIds: ['/app/src/lib/store.ts'], dynamicallyImportedIds: [] },
		'/app/src/lib/store.ts': { importedIds: [], dynamicallyImportedIds: [] },
		'/app/src/lib/fmt.ts': { importedIds: [], dynamicallyImportedIds: [] },
		'/app/src/Plain.svelte': { importedIds: ['/app/src/lib/fmt.ts'], dynamicallyImportedIds: [] },
		'/app/src/Locale.svelte': { importedIds: [], dynamicallyImportedIds: [] }
	};
	const bundle = {
		graph: (id: string) => graph[id] ?? null,
		module_ids: () => Object.keys(graph),
		rendered: () => true,
		chunk_file: 'manifest.js',
		file_name: String,
		facade_file: () => undefined
	};

	test('names every region that reads its page, with the first import chain to the module that made it', () => {
		const c = compiler_with(
			{
				aaaaaaaaaaaa: '/app/src/Header.svelte',
				bbbbbbbbbbbb: '/app/src/Footer.svelte',
				cccccccccccc: '/app/src/Plain.svelte',
				dddddddddddd: '/app/src/Locale.svelte'
			},
			{
				'/app/src/lib/store.ts': 'unknown',
				'/app/src/lib/fmt.ts': new Set(),
				'/app/src/Locale.svelte': new Set(['locale', 'user'])
			}
		);
		const leg = {
			server: true,
			relocated: new Map<string, number>(),
			late_server_regions: new Map<string, string>(),
			page_reads: null as PageReadAnswers | null,
			kit: KIT
		};
		c.relocate(PLACEHOLDER, leg, bundle);
		expect(leg.page_reads).not.toBeNull();
		expect(page_read_report(leg.page_reads!, '/app')).toBe(dedent`
			[ogygia] page lookups: 3 of 4 server regions read their page, so each request for one looks its page up
			https://ogygiajs.dev/e/page_read_report?readers=3&regions=4
			  src/lib/store.ts:7 — \`page.data\` is spread (2 regions)
			    src/Footer.svelte → src/lib/store.ts
			    src/Header.svelte → src/lib/nav.ts → src/lib/store.ts
			  src/Locale.svelte — it reads page.data.locale, page.data.user (1 region)
			    src/Locale.svelte
		`);
	});

	test('names the module that made a region’s keys unknown, not an earlier reader whose keys are known', () => {
		const c = compiler_with(
			{ aaaaaaaaaaaa: '/app/src/Header.svelte' },
			{ '/app/src/lib/fmt.ts': new Set(['locale']), '/app/src/lib/store.ts': 'unknown' }
		);
		const leg = {
			server: true,
			relocated: new Map<string, number>(),
			late_server_regions: new Map<string, string>(),
			page_reads: null as PageReadAnswers | null,
			kit: KIT
		};
		c.relocate(PLACEHOLDER, leg, bundle);
		expect(page_read_report(leg.page_reads!, '/app').split('\n').slice(2)).toEqual([
			'  src/lib/store.ts:7 — `page.data` is spread (1 region)',
			'    src/Header.svelte → src/lib/nav.ts → src/lib/store.ts'
		]);
	});

	test('names the import of Kit that made a region read, in a module seed shaping did not pin', () => {
		const kit = '/app/node_modules/@sveltejs/kit/src/runtime/app/state/index.js';
		const c = compiler_with(
			{ aaaaaaaaaaaa: '/app/src/Header.svelte', cccccccccccc: '/app/src/Plain.svelte' },
			{}
		);
		const leg = {
			server: true,
			relocated: new Map<string, number>(),
			late_server_regions: new Map<string, string>(),
			page_reads: null as PageReadAnswers | null,
			kit: KIT
		};
		const kit_graph: Record<string, { importedIds: string[]; dynamicallyImportedIds: string[] }> = {
			...graph,
			'/app/src/lib/store.ts': { importedIds: [kit], dynamicallyImportedIds: [] },
			[kit]: { importedIds: [], dynamicallyImportedIds: [] }
		};
		c.relocate(PLACEHOLDER, leg, {
			...bundle,
			graph: (id) => kit_graph[id] ?? null,
			module_ids: () => Object.keys(kit_graph)
		});
		expect(page_read_report(leg.page_reads!, '/app').split('\n').slice(2)).toEqual([
			'  src/lib/store.ts — it imports $app/state or $app/stores, and seed shaping did not pin what it reads (1 region)',
			'    src/Header.svelte → src/lib/nav.ts → src/lib/store.ts'
		]);
	});
});
