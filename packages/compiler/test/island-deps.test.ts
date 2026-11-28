import { describe, expect, test } from 'vitest';
import {
	collectIslandDepModulepreloads,
	collect_inline_css,
	interactivity_facts,
	summarize_chunk_contents,
	chunk_module_bytes,
	islandDepsHandoffPath,
	island_deps_module,
	kit_remote_hash,
	remote_hash_of,
	module_key,
	module_origin,
	duplicate_modules
} from '../src/link/island-deps.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dedent } from '@ogygia/core/contract';

/** A generated module, loaded as the server would load it. */
async function load_module(src: string) {
	const file = path.join(
		os.tmpdir(),
		`og-island-deps-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`
	);
	fs.writeFileSync(file, src);
	try {
		return await import(file);
	} finally {
		fs.rmSync(file, { force: true });
	}
}

/** The prod SSR module with `json` as its inlined build handoff. */
const with_handoff = (json: unknown) =>
	load_module(
		island_deps_module(true, null).replace(
			"'__OGYGIA_ISLAND_DEPS_INLINE__'",
			JSON.stringify(JSON.stringify(json))
		)
	);

describe('one module, two copies', () => {
	test('a package file by its source and its build, or two installed versions, is one key; the copies say where they came from', () => {
		expect(module_key('/w/packages/ogygia/src/runtime/beacon.ts')).toBe('ogygia/runtime/beacon');
		expect(module_key('/w/packages/ogygia/dist/runtime/beacon.js')).toBe('ogygia/runtime/beacon');
		expect(
			module_key(
				'/w/node_modules/.pnpm/svelte@5.56.8/node_modules/svelte/src/internal/client/index.js'
			)
		).toBe('svelte/internal/client/index');
		expect(
			module_key('/w/node_modules/.pnpm/@scope+lib@1.0.0/node_modules/@scope/lib/dist/a.mjs')
		).toBe('@scope/lib/a');
		expect(module_key('\0vite/preload-helper')).toBeNull();
		expect(module_origin('/w/packages/ogygia/dist/runtime/beacon.js')).toBe('ogygia/dist');
		// a package kept inside an app's own src: its dist, not the app's src
		expect(module_origin('/w/apps/x/src/lib/dup-pkg/dist/catalog.js')).toBe('dup-pkg/dist');
		expect(module_key('/w/apps/x/src/lib/dup-pkg/dist/catalog.js')).toBe(
			module_key('/w/apps/x/src/lib/dup-pkg/src/catalog.ts')
		);
		expect(
			module_origin('/w/node_modules/.pnpm/svelte@5.56.8_acorn@8/node_modules/svelte/src/a.js')
		).toBe('svelte@5.56.8');
		expect(
			module_origin('/w/node_modules/.pnpm/@scope+lib@1.0.0/node_modules/@scope/lib/dist/a.mjs')
		).toBe('@scope/lib@1.0.0');
	});
	test('only a key with two ids is a duplicate; small copies are left out; the heaviest first', () => {
		const size: Record<string, number> = {
			'/w/packages/ogygia/dist/runtime/beacon.js': 50_000,
			'/w/packages/ogygia/src/runtime/beacon.ts': 50_000,
			'/w/packages/ogygia/dist/ref.js': 4_900,
			'/w/packages/ogygia/src/ref.ts': 1_400,
			'/w/apps/x/src/lib/A.svelte': 9_000,
			'/w/packages/ogygia/dist/tiny.js': 100,
			'/w/packages/ogygia/src/tiny.ts': 100
		};
		const d = duplicate_modules([
			{
				file: '_app/immutable/og-runtime.js',
				ids: [
					'/w/packages/ogygia/dist/runtime/beacon.js',
					'/w/packages/ogygia/dist/ref.js',
					'/w/packages/ogygia/dist/tiny.js'
				],
				size_of: (id) => size[id]
			},
			{
				file: '_app/immutable/chunks/I.js',
				ids: [
					'/w/packages/ogygia/src/runtime/beacon.ts',
					'/w/packages/ogygia/src/ref.ts',
					'/w/apps/x/src/lib/A.svelte',
					'/w/packages/ogygia/src/tiny.ts'
				],
				size_of: (id) => size[id]
			}
		]);
		expect(d.map((x) => x.name)).toEqual(['ogygia/runtime/beacon', 'ogygia/ref']);
		expect(d[0].copies).toEqual([
			{ file: '/_app/immutable/og-runtime.js', bytes: 50_000, from: 'ogygia/dist' },
			{ file: '/_app/immutable/chunks/I.js', bytes: 50_000, from: 'ogygia/src' }
		]);
	});
});

const FACADE = '/_app/immutable/og-region.aaaaaaaaaaaa.js';
const ISLAND_REMOTES_FN_RE = /export function region_remotes\(_?entry\)\s*\{([^}]*)\}/;

describe('collectIslandDepModulepreloads', () => {
	test('walks transitive static imports for og-region facades', () => {
		const bundle = {
			'_app/immutable/og-region.abc123def456.js': {
				type: 'chunk',
				fileName: '_app/immutable/og-region.abc123def456.js',
				imports: ['_app/immutable/chunk-shared-aaaa.js']
			},
			'_app/immutable/chunk-shared-aaaa.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunk-shared-aaaa.js',
				imports: ['_app/immutable/chunk-leaf-bbbb.js']
			},
			'_app/immutable/chunk-leaf-bbbb.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunk-leaf-bbbb.js',
				imports: []
			},
			'_app/immutable/og-region.deadbeef0001.js': {
				type: 'chunk',
				fileName: '_app/immutable/og-region.deadbeef0001.js',
				imports: ['_app/immutable/chunk-shared-aaaa.js']
			},
			'_app/immutable/unrelated-entry.js': {
				type: 'chunk',
				fileName: '_app/immutable/unrelated-entry.js',
				imports: ['_app/immutable/chunk-leaf-bbbb.js']
			}
		};

		const { js } = collectIslandDepModulepreloads(bundle);
		expect(js['/_app/immutable/og-region.abc123def456.js']).toEqual([
			'/_app/immutable/chunk-shared-aaaa.js',
			'/_app/immutable/chunk-leaf-bbbb.js'
		]);
		expect(js['/_app/immutable/og-region.deadbeef0001.js']).toEqual([
			'/_app/immutable/chunk-shared-aaaa.js',
			'/_app/immutable/chunk-leaf-bbbb.js'
		]);
		expect(js['/_app/immutable/unrelated-entry.js']).toBeUndefined();
	});

	// THE RUNTIME's static imports ride the same handoff, keyed by its URL: SSR hints them beside the
	// runtime script so they download with it (document-tail.ts `runtime_bootstrap_tags`). Only STATIC
	// imports — its lazy chunks (the hydrate core) load on the first wake, never at boot.
	test('records the runtime chunk’s static imports (not its lazy chunks) under its URL', () => {
		// The name an app WITH `hooks.client` gets (ctx.runtime_chunk_filename appends `h`): a pattern
		// once missed it and those apps shipped the runtime with no preloads. Matched by exact name now.
		const rt = '_app/immutable/og-runtime.7ad45d806655-d6559b01h.js';
		const bundle = {
			[rt]: {
				type: 'chunk',
				fileName: rt,
				imports: ['_app/immutable/chunks/helper.js', '_app/immutable/chunks/shared.js'],
				dynamicImports: ['_app/immutable/chunks/hydrate-core.js']
			},
			'_app/immutable/chunks/helper.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunks/helper.js',
				imports: []
			},
			'_app/immutable/chunks/shared.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunks/shared.js',
				imports: ['_app/immutable/chunks/helper.js']
			},
			'_app/immutable/chunks/hydrate-core.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunks/hydrate-core.js',
				imports: ['_app/immutable/chunks/shared.js']
			}
		};
		expect(collectIslandDepModulepreloads(bundle, [], null, null, null, rt).js[`/${rt}`]).toEqual([
			'/_app/immutable/chunks/helper.js',
			'/_app/immutable/chunks/shared.js'
		]);
	});

	test('the first wake’s code: the chunk that bundles the hydrate core (by its exact id) and its static imports, less what the runtime already imports', () => {
		const rt = '_app/immutable/og-runtime.abcdef123456.js';
		const CORE = '/repo/packages/core/dist/runtime/hydrate-core.js';
		const bundle = {
			[rt]: {
				type: 'chunk',
				fileName: rt,
				imports: ['_app/immutable/chunks/shared.js'],
				dynamicImports: ['_app/immutable/chunks/hc.js']
			},
			'_app/immutable/chunks/shared.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunks/shared.js',
				imports: []
			},
			'_app/immutable/chunks/svelte.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunks/svelte.js',
				imports: ['_app/immutable/chunks/shared.js']
			},
			'_app/immutable/chunks/look-alike.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunks/look-alike.js',
				imports: [],
				moduleIds: ['/elsewhere/runtime/hydrate-core.js']
			},
			'_app/immutable/chunks/hc.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunks/hc.js',
				imports: ['_app/immutable/chunks/svelte.js', '_app/immutable/chunks/shared.js'],
				moduleIds: [CORE, '/repo/packages/core/dist/runtime/hydrate-features.js']
			}
		};
		const wake = (core: string | null) =>
			collectIslandDepModulepreloads(bundle, [], null, null, null, rt, null, core).wake;
		expect(wake(CORE)).toEqual([
			'/_app/immutable/chunks/hc.js',
			'/_app/immutable/chunks/svelte.js'
		]);
		expect(wake('/repo/packages/core/dist/runtime/hydrate-core.jsx')).toEqual([]);
		expect(wake(null)).toEqual([]);
	});

	test('only a chunk named like a facade is an island entry', () => {
		const bundle = {
			'_app/immutable/og-region.abc123.js': { type: 'chunk', imports: [] },
			'_app/immutable/chunks/og-region-helper.js': { type: 'chunk', imports: [] },
			'_app/immutable/og-region.notahash.js': { type: 'chunk', imports: [] }
		};
		expect(Object.keys(collectIslandDepModulepreloads(bundle).js)).toEqual([
			'/_app/immutable/og-region.abc123.js'
		]);
	});

	test('with entries given, every map is keyed by the identity, never the hashed file', () => {
		const island = '_app/immutable/og-region.abc123-9f8e.js';
		const rt = '_app/immutable/og-runtime-1a2b.js';
		const bundle = {
			[island]: { type: 'chunk', fileName: island, imports: ['_app/immutable/chunks/a.js'] },
			[rt]: { type: 'chunk', fileName: rt, imports: ['_app/immutable/chunks/a.js'] },
			'_app/immutable/chunks/a.js': { type: 'chunk', imports: [] }
		};
		const out = collectIslandDepModulepreloads(bundle, [], null, null, null, rt, {
			islands: new Map([[island, '/_app/immutable/og-region.abc123.js']]),
			runtime: '/_app/immutable/og-runtime.js'
		});
		expect(Object.keys(out.js).sort()).toEqual([
			'/_app/immutable/og-region.abc123.js',
			'/_app/immutable/og-runtime.js'
		]);
	});

	test('dedupes cycles and skips the facade itself', () => {
		const facade = '_app/immutable/og-region.ffffffffffff.js';
		const bundle = {
			[facade]: {
				type: 'chunk',
				fileName: facade,
				imports: ['_app/immutable/a.js', facade]
			},
			'_app/immutable/a.js': {
				type: 'chunk',
				fileName: '_app/immutable/a.js',
				imports: ['_app/immutable/b.js']
			},
			'_app/immutable/b.js': {
				type: 'chunk',
				fileName: '_app/immutable/b.js',
				imports: ['_app/immutable/a.js']
			}
		};
		expect(collectIslandDepModulepreloads(bundle).js[`/${facade}`]).toEqual([
			'/_app/immutable/a.js',
			'/_app/immutable/b.js'
		]);
	});

	test('ignores assets; the runtime is recorded only under its EXACT name (a phantom import skipped)', () => {
		const bundle = {
			'_app/immutable/foo.css': { type: 'asset', fileName: '_app/immutable/foo.css' },
			'_app/immutable/og-runtime.abcdef123456.js': {
				type: 'chunk',
				fileName: '_app/immutable/og-runtime.abcdef123456.js',
				imports: ['_app/immutable/x.js'] // not an emitted chunk — never hinted
			}
		};
		const empty = {
			wake: [],
			css: {},
			page: {},
			page_keys: {},
			remotes: {},
			env: {},
			runtime_env: null,
			interactivity: {},
			hazards: {},
			contents: {},
			heavy: {},
			dupes: []
		};
		// not told which chunk is the runtime → nothing is (no guessing from the name)
		expect(collectIslandDepModulepreloads(bundle)).toEqual({ js: {}, ...empty });
		// told → recorded, and a leading slash on the name is fine
		expect(
			collectIslandDepModulepreloads(
				bundle,
				[],
				null,
				null,
				null,
				'/_app/immutable/og-runtime.abcdef123456.js'
			)
		).toEqual({ js: { '/_app/immutable/og-runtime.abcdef123456.js': [] }, ...empty });
	});

	// INTERACTIVITY FACTS (the profiler's wake advisor): counted over the island's OWN components
	// in its closure, each file once, dependencies and ogygia's own wrappers skipped; without a
	// source reader the map stays empty (the handoff is byte-stable for builds that never ask).
	describe('interactivity', () => {
		const SRC: Record<string, string> = {
			'/app/src/lib/Card.svelte': `<script>let n = $state(0); let el; $effect(() => {});\x3C/script><button onclick={() => n++} bind:this={el} use:tip>{n}</button><input on:input={f}>`,
			'/app/src/lib/Static.svelte': '<h1>{title}</h1>',
			'/app/node_modules/lib/Widget.svelte': '<button onclick={x}>dep</button>'
		};
		const bundle = {
			[FACADE.slice(1)]: {
				type: 'chunk',
				fileName: FACADE.slice(1),
				imports: ['_app/immutable/chunk-a.js'],
				moduleIds: ['/app/src/lib/Card.svelte', '/app/src/lib/Card.svelte?og-region=x']
			},
			'_app/immutable/chunk-a.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunk-a.js',
				imports: [],
				moduleIds: [
					'/app/src/lib/Static.svelte',
					'/app/node_modules/lib/Widget.svelte',
					'/app/src/lib/util.js'
				]
			}
		};
		const read = (id: string) => SRC[id] ?? null;

		test('counts handlers / state / effects / binds / actions across the closure, one file once', () => {
			expect(interactivity_facts(SRC['/app/src/lib/Card.svelte'])).toEqual({
				handlers: 2,
				state: 1,
				effects: 1,
				binds: 1,
				actions: 1,
				awaits: 0,
				shared: 0,
				files: 1
			});
			const { interactivity } = collectIslandDepModulepreloads(
				bundle,
				undefined,
				undefined,
				undefined,
				read
			);
			expect(interactivity[FACADE]).toEqual({
				handlers: 2,
				state: 1,
				effects: 1,
				binds: 1,
				actions: 1,
				awaits: 0,
				shared: 0,
				remotes: 0,
				files: 2
			});
		});

		test("the lines that draw differently in the browser: the app's and the site kit's, never another package's", () => {
			const src: Record<string, string> = {
				'/app/src/lib/Clock.svelte': dedent`
						<script>
							const where = typeof window === 'undefined' ? 'server' : 'browser';
						</script>
						<p>{where}</p>
					`,
				'/app/node_modules/ogygia/dist/content/site/components/Sidebar.svelte': dedent`
						<script>
							let { site } = $props();
							const tree = await site.nav();
						</script>
					`,
				'/app/node_modules/lib/Widget.svelte': '<p>{Date.now()}</p>'
			};
			const b = {
				[FACADE.slice(1)]: {
					type: 'chunk',
					fileName: FACADE.slice(1),
					imports: [],
					moduleIds: [
						'/app/src/lib/Clock.svelte',
						'/app/node_modules/ogygia/dist/content/site/components/Sidebar.svelte',
						'/app/node_modules/lib/Widget.svelte'
					]
				}
			};
			const { hazards } = collectIslandDepModulepreloads(
				b,
				undefined,
				undefined,
				undefined,
				(id: string) => src[id] ?? null
			);
			expect(hazards[FACADE]).toEqual([
				{
					file: 'src/lib/Clock.svelte',
					line: 2,
					code: "const where = typeof window === 'undefined' ? 'server' : 'browser';",
					kind: 'browser',
					reads: 'typeof window'
				},
				{
					file: 'ogygia/content/site/components/Sidebar.svelte',
					line: 3,
					code: 'const tree = await site.nav();',
					kind: 'await'
				}
			]);
		});

		test('an await in the markup is a value that lands after the wake (a live query, a promise)', () => {
			expect(interactivity_facts('<p>{await c}</p>{#await p then v}{v}{/await}').awaits).toBe(2);
			expect(interactivity_facts('<p>{c.current}</p>').awaits).toBe(0);
		});

		test('state another island can change: a context read, a rune module import', () => {
			expect(
				interactivity_facts(
					"<script>import { roomCtx } from '$lib/room-context.svelte.js'; const c = roomCtx.get();</script>{c.count}"
				).shared
			).toBe(1);
			expect(
				interactivity_facts(
					"<script>import { getContext } from 'svelte'; const n = getContext('room');</script>"
				).shared
			).toBe(1);
			expect(
				interactivity_facts(
					'<script lang="ts">const g = getContext<string>(\'greeting\');</script>'
				).shared
			).toBe(1);
			expect(interactivity_facts("<script>import X from './X.svelte';</script><X />").shared).toBe(
				0
			);
		});

		test('what is inside each chunk: app files first, packages named, the runtimes plainly, capped', () => {
			const { contents } = collectIslandDepModulepreloads(bundle);
			expect(contents[FACADE]).toEqual(['src/lib/Card.svelte']);
			expect(contents['/_app/immutable/chunk-a.js']).toEqual([
				'src/lib/Static.svelte',
				'src/lib/util.js',
				'lib'
			]);
			expect(
				summarize_chunk_contents([
					'\0virtual:x',
					'/app/node_modules/svelte/src/internal/client/index.js',
					'/app/node_modules/svelte/src/internal/client/dom.js',
					'/app/node_modules/ogygia/dist/runtime/core.js',
					'/app/node_modules/@sveltejs/kit/src/runtime/client/x.js',
					'/app/node_modules/@scope/pkg/dist/i.js',
					'/app/node_modules/date-fns/index.js',
					'/app/node_modules/.pnpm/esm-env@1.0.0/node_modules/esm-env/index.js',
					'/app/node_modules/.pnpm/svelte@5.0.0/node_modules/svelte/src/internal/client/x.js',
					'C:\\app\\src\\lib\\a.ts?og-region=1',
					...Array.from({ length: 8 }, (_, i) => `/app/src/lib/f${i}.ts`)
				])
			).toEqual([
				'src/lib/a.ts',
				'src/lib/f0.ts',
				'src/lib/f1.ts',
				'src/lib/f2.ts',
				'src/lib/f3.ts',
				'src/lib/f4.ts',
				'svelte runtime',
				'ogygia runtime',
				'@sveltejs/kit',
				'@scope/pkg',
				'date-fns',
				'+4 more'
			]);
		});

		test('with the bundler’s sizes, the heaviest are named first (a big file is never hidden in "+N more")', () => {
			const ids = [
				...Array.from({ length: 7 }, (_, i) => `/app/src/lib/small${i}.ts`),
				'/app/src/lib/Icons.svelte',
				'/app/node_modules/tiny/i.js',
				'/app/node_modules/big/i.js'
			];
			const size = (id: string) =>
				id.includes('Icons') ? 68_000 : id.includes('/big/') ? 40_000 : 100;
			const out = summarize_chunk_contents(ids, 6, 5, size);
			expect(out[0]).toBe('src/lib/Icons.svelte');
			expect(out.slice(6, 8)).toEqual(['big', 'tiny']);
			expect(out.at(-1)).toBe('+2 more');
			// without sizes: the module order, as before
			expect(summarize_chunk_contents(ids)[0]).toBe('src/lib/small0.ts');
		});

		test('a pnpm package is named by its last node_modules segment', () => {
			expect(
				summarize_chunk_contents(['/app/node_modules/.pnpm/foo@1.0.0/node_modules/foo/index.js'])
			).toEqual(['foo']);
		});

		test('the contents the collector keeps name the heaviest module first', () => {
			const facade = '_app/immutable/og-region.abc123.js';
			const bundle = {
				[facade]: {
					type: 'chunk',
					fileName: facade,
					imports: [],
					moduleIds: ['/app/src/lib/small.ts', '/app/src/lib/Big.svelte'],
					modules: {
						'/app/src/lib/small.ts': { renderedLength: 10 },
						'/app/src/lib/Big.svelte': { renderedLength: 9000 }
					}
				}
			};
			expect(collectIslandDepModulepreloads(bundle).contents[`/${facade}`]).toEqual([
				'src/lib/Big.svelte',
				'src/lib/small.ts'
			]);
		});

		test('a chunk’s heaviest named modules with their bytes, a package summed, and the chunk total', () => {
			const ids = [
				'/app/src/lib/Icons.svelte',
				'/app/src/lib/Card.svelte',
				'/app/node_modules/pkg/a.js',
				'/app/node_modules/pkg/b.js',
				'\0virtual:x'
			];
			const size = (id: string) =>
				id.includes('Icons') ? 68_000 : id.includes('Card') ? 2_000 : 1_500;
			expect(chunk_module_bytes(ids, size)).toEqual({
				total: 73_000,
				top: [
					{ name: 'src/lib/Icons.svelte', bytes: 68_000 },
					{ name: 'pkg', bytes: 3_000 },
					{ name: 'src/lib/Card.svelte', bytes: 2_000 }
				]
			});
		});

		test('every chunk the build emitted is summarized, not only the ones islands pull', () => {
			const { contents } = collectIslandDepModulepreloads({
				...bundle,
				'_app/immutable/chunks/hydrate-core.js': {
					type: 'chunk',
					fileName: '_app/immutable/chunks/hydrate-core.js',
					imports: [],
					moduleIds: ['/app/node_modules/ogygia/dist/runtime/hydrate-core.js']
				},
				'_app/immutable/entry/start.js': {
					type: 'chunk',
					fileName: '_app/immutable/entry/start.js',
					imports: [],
					moduleIds: [
						'/app/node_modules/@sveltejs/kit/src/runtime/client/entry.js',
						'/app/node_modules/svelte/src/internal/client/index.js'
					]
				},
				'_app/immutable/assets/x.css': { type: 'asset', fileName: '_app/immutable/assets/x.css' }
			} as Parameters<typeof collectIslandDepModulepreloads>[0]);
			expect(contents['/_app/immutable/chunks/hydrate-core.js']).toEqual(['ogygia runtime']);
			expect(contents['/_app/immutable/entry/start.js']).toEqual([
				'@sveltejs/kit',
				'svelte runtime'
			]);
			expect(contents['/_app/immutable/assets/x.css']).toBeUndefined();
			// the island's own entries are unchanged
			expect(contents[FACADE]).toEqual(['src/lib/Card.svelte']);
		});

		test('no reader → no facts; a pure-markup island reads as zero everywhere', () => {
			expect(collectIslandDepModulepreloads(bundle).interactivity).toEqual({});
			const only_static = {
				[FACADE.slice(1)]: {
					type: 'chunk',
					fileName: FACADE.slice(1),
					imports: [],
					moduleIds: ['/app/src/lib/Static.svelte']
				}
			};
			expect(
				collectIslandDepModulepreloads(only_static, undefined, undefined, undefined, read)
					.interactivity[FACADE]
			).toEqual({
				handlers: 0,
				state: 0,
				effects: 0,
				binds: 0,
				actions: 0,
				awaits: 0,
				shared: 0,
				remotes: 0,
				files: 1
			});
		});
	});

	// `page[entry]` — does the island's chunk closure bundle a page-reading shim? Decides whether the
	// handle ships the page seed (Region.svelte → `islandReadsPage`).
	describe('page-reader map', () => {
		const SHIM = '/pkg/shims/app-state.svelte.js';
		const bundle = (facade_ids: string[], dep_ids: string[]) => ({
			'_app/immutable/og-region.aaaaaaaaaaaa.js': {
				type: 'chunk',
				fileName: '_app/immutable/og-region.aaaaaaaaaaaa.js',
				imports: ['_app/immutable/chunks/dep.js'],
				moduleIds: facade_ids
			},
			'_app/immutable/chunks/dep.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunks/dep.js',
				imports: [],
				moduleIds: dep_ids
			}
		});
		test('shim in the facade itself → reads', () => {
			const r = collectIslandDepModulepreloads(bundle([SHIM, '/app/src/lib/A.svelte'], []), [SHIM]);
			expect(r.page['/_app/immutable/og-region.aaaaaaaaaaaa.js']).toBe(true);
		});
		test('shim in a transitive dep chunk → reads', () => {
			const r = collectIslandDepModulepreloads(bundle(['/app/src/lib/A.svelte'], [SHIM]), [SHIM]);
			expect(r.page['/_app/immutable/og-region.aaaaaaaaaaaa.js']).toBe(true);
		});
		test('no shim anywhere in the closure → does not read (false, present in the map)', () => {
			const r = collectIslandDepModulepreloads(
				bundle(['/app/src/lib/A.svelte'], ['/app/src/lib/B.svelte']),
				[SHIM]
			);
			expect(r.page['/_app/immutable/og-region.aaaaaaaaaaaa.js']).toBe(false);
		});
		test('module ids with a query suffix or Windows separators still match', () => {
			const r = collectIslandDepModulepreloads(
				bundle(['C:\\pkg\\shims\\app-state.svelte.js?og-region'], []),
				['C:/pkg/shims/app-state.svelte.js']
			);
			expect(r.page['/_app/immutable/og-region.aaaaaaaaaaaa.js']).toBe(true);
		});
		test('no reader files given → every entry false (the map still lists it)', () => {
			const r = collectIslandDepModulepreloads(bundle([SHIM], [SHIM]));
			expect(r.page['/_app/immutable/og-region.aaaaaaaaaaaa.js']).toBe(false);
		});
	});

	// SEED SHAPING — `page_keys[entry]`: the union of the `page.data` keys every module in the
	// closure reads (the transform's per-module answer), or null = ship all.
	describe('page-keys map', () => {
		const SHIM = '/pkg/shims/app-state.svelte.js';
		const ENTRY = '/_app/immutable/og-region.aaaaaaaaaaaa.js';
		const bundle = (facade_ids: string[], dep_ids: string[]) => ({
			'_app/immutable/og-region.aaaaaaaaaaaa.js': {
				type: 'chunk',
				fileName: '_app/immutable/og-region.aaaaaaaaaaaa.js',
				imports: ['_app/immutable/chunks/dep.js'],
				moduleIds: facade_ids
			},
			'_app/immutable/chunks/dep.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunks/dep.js',
				imports: [],
				moduleIds: dep_ids
			}
		});
		const keys_of = (table: Record<string, Set<string> | 'unknown'>) => (id: string) =>
			table[id] ?? null;

		test('keys union across the facade and a dep chunk, sorted', () => {
			const r = collectIslandDepModulepreloads(
				bundle([SHIM, '/app/src/lib/A.svelte'], ['/app/src/lib/util.ts']),
				[SHIM],
				null,
				keys_of({
					'/app/src/lib/A.svelte': new Set(['user', '_locale']),
					'/app/src/lib/util.ts': new Set(['flags'])
				})
			);
			expect(r.page[ENTRY]).toBe(true);
			expect(r.page_keys[ENTRY]).toEqual(['_locale', 'flags', 'user']);
		});
		test('one unpinned module → null (ship all)', () => {
			const r = collectIslandDepModulepreloads(
				bundle([SHIM, '/app/src/lib/A.svelte'], ['/app/src/lib/util.ts']),
				[SHIM],
				null,
				keys_of({ '/app/src/lib/A.svelte': new Set(['user']), '/app/src/lib/util.ts': 'unknown' })
			);
			expect(r.page_keys[ENTRY]).toBeNull();
		});
		test('a reader whose keys no module recorded → null (the page reached through unseen code)', () => {
			const r = collectIslandDepModulepreloads(
				bundle([SHIM, '/app/src/lib/A.svelte'], []),
				[SHIM],
				null,
				keys_of({})
			);
			expect(r.page[ENTRY]).toBe(true);
			expect(r.page_keys[ENTRY]).toBeNull();
		});
		test('a non-reader has no page_keys entry; query suffixes are stripped for the lookup', () => {
			const r = collectIslandDepModulepreloads(
				bundle(['/app/src/lib/A.svelte?og-region'], ['/app/src/lib/B.svelte']),
				[SHIM],
				null,
				keys_of({ '/app/src/lib/A.svelte': new Set(['x']) })
			);
			expect(r.page[ENTRY]).toBe(false);
			expect(ENTRY in r.page_keys).toBe(false);
		});

		// DYNAMIC-IMPORT SEED COMPLETENESS. A component `await import`ed inside island markup mounts in
		// the island's own client and reads the island's page shim — so its `page.data` keys belong in
		// the island's seed, exactly like remotes it calls. The static preload walk stops at the dynamic
		// edge; the seed walk must not, or the dynamic branch reads an unseeded key as `undefined` and
		// the island discards (da1f: a search bar `await import`ing a logged-in widget that read
		// `page.data.locale`).
		const dyn_bundle = (facade_ids: string[], dyn_ids: string[]) => ({
			'_app/immutable/og-region.aaaaaaaaaaaa.js': {
				type: 'chunk',
				fileName: '_app/immutable/og-region.aaaaaaaaaaaa.js',
				imports: [],
				dynamicImports: ['_app/immutable/chunks/dyn.js'],
				moduleIds: facade_ids
			},
			'_app/immutable/chunks/dyn.js': {
				type: 'chunk',
				fileName: '_app/immutable/chunks/dyn.js',
				imports: [],
				dynamicImports: [],
				moduleIds: dyn_ids
			}
		});
		test('a dynamically-imported page reader contributes its keys to the parent seed', () => {
			const r = collectIslandDepModulepreloads(
				dyn_bundle(
					[SHIM, '/app/src/lib/SearchBar.svelte'],
					[SHIM, '/app/src/lib/GuidedSearch.svelte']
				),
				[SHIM],
				null,
				keys_of({
					'/app/src/lib/SearchBar.svelte': new Set(['searchBarMarkup']),
					'/app/src/lib/GuidedSearch.svelte': new Set(['locale'])
				})
			);
			expect(r.page[ENTRY]).toBe(true);
			expect(r.page_keys[ENTRY]).toEqual(['locale', 'searchBarMarkup']);
		});
		test('an island that reads the page ONLY through a dynamic import still asks for the seed', () => {
			const r = collectIslandDepModulepreloads(
				dyn_bundle(['/app/src/lib/Host.svelte'], [SHIM, '/app/src/lib/GuidedSearch.svelte']),
				[SHIM],
				null,
				keys_of({ '/app/src/lib/GuidedSearch.svelte': new Set(['locale']) })
			);
			expect(r.page[ENTRY]).toBe(true);
			expect(r.page_keys[ENTRY]).toEqual(['locale']);
		});
		test('an unpinned dynamically-imported reader ships all (fail-open, like a static one)', () => {
			const r = collectIslandDepModulepreloads(
				dyn_bundle(
					[SHIM, '/app/src/lib/SearchBar.svelte'],
					[SHIM, '/app/src/lib/GuidedSearch.svelte']
				),
				[SHIM],
				null,
				keys_of({
					'/app/src/lib/SearchBar.svelte': new Set(['searchBarMarkup']),
					'/app/src/lib/GuidedSearch.svelte': 'unknown'
				})
			);
			expect(r.page[ENTRY]).toBe(true);
			expect(r.page_keys[ENTRY]).toBeNull();
		});
	});

	test('collects CSS from the facade + dep chunks (viteMetadata.importedCss)', () => {
		const facade = '_app/immutable/og-region.c55beef00001.js';
		const bundle = {
			[facade]: {
				type: 'chunk',
				fileName: facade,
				imports: ['_app/immutable/dep.js'],
				viteMetadata: { importedCss: new Set(['_app/immutable/card.abcd.css']) }
			},
			'_app/immutable/dep.js': {
				type: 'chunk',
				fileName: '_app/immutable/dep.js',
				imports: [],
				viteMetadata: { importedCss: new Set(['_app/immutable/shared.ef01.css']) }
			}
		};
		expect(collectIslandDepModulepreloads(bundle).css[`/${facade}`]).toEqual([
			'/_app/immutable/card.abcd.css',
			'/_app/immutable/shared.ef01.css'
		]);
	});
});

// REMOTE SEED ONLY WHEN REACHABLE — per facade, the Kit remote modules anywhere in its chunk
// closure (static + dynamic), named by the id-hash Kit mints them with, so the handle can seed an
// SSR-resolved remote only for a page with an island that can call it.
describe("Kit's public env map (KIT-PUBLIC-ENV)", () => {
	const KIT_ENV = '/app/.svelte-kit/generated/build/env/public/client.js';
	const chunk = (fileName: string, moduleIds: string[], dynamicImports: string[] = []) => ({
		type: 'chunk',
		fileName,
		moduleIds,
		imports: [] as string[],
		dynamicImports
	});
	const facade = (moduleIds: string[], dynamicImports: string[] = []) =>
		chunk('_app/immutable/og-region.aaaaaaaaaaaa.js', moduleIds, dynamicImports);
	const bundle = (chunks: ReturnType<typeof chunk>[]) =>
		Object.fromEntries(chunks.map((c) => [c.fileName, c]));

	test("an island whose closure holds Kit's $app/env/public reads it, behind a dynamic import too", () => {
		expect(collectIslandDepModulepreloads(bundle([facade([KIT_ENV])])).env[FACADE]).toBe(true);
		const lazy = bundle([
			facade(['/app/src/lib/A.svelte'], ['_app/immutable/chunks/lazy.js']),
			chunk('_app/immutable/chunks/lazy.js', [KIT_ENV])
		]);
		expect(collectIslandDepModulepreloads(lazy).env[FACADE]).toBe(true);
	});

	test("the runtime's own chunks: in its static imports is 'boot', only in what it imports later 'lazy', nowhere null", () => {
		const RT = '_app/immutable/og-runtime.abcdef123456.js';
		const DEP = '_app/immutable/chunks/dep.js';
		const runtime_env = (imports: string[], lazy: string[], dep: string[]) =>
			collectIslandDepModulepreloads(
				bundle([{ ...chunk(RT, ['/rt/core.js'], lazy), imports }, chunk(DEP, dep)]),
				[],
				null,
				null,
				null,
				RT
			).runtime_env;
		expect(runtime_env([DEP], [], [KIT_ENV])).toBe('boot');
		expect(runtime_env([], [DEP], [KIT_ENV])).toBe('lazy');
		expect(runtime_env([DEP], [], ['/app/src/hooks.js'])).toBe(null);
		const server = island_deps_module(true, null);
		expect(server).toContain('load().runtime_env');
		expect(island_deps_module(true, '/app')).toContain("runtime_reads_env() { return 'lazy'; }");
		expect(island_deps_module(false, null)).toContain('runtime_reads_env() { return null; }');
	});

	test("a module the runtime's own file holds that imports it later itself (a plugin's browser half and what it loads) is 'boot': nothing holds that import; the runtime's own later imports are held", () => {
		const RT = '_app/immutable/og-runtime.abcdef123456.js';
		const LATER = '_app/immutable/chunks/later.js';
		const PLUGIN = '/app/plugin/client.js';
		const CORE = '/pkg/core/dist/runtime/core.js';
		const ENTRY = '\0ogygia:boot/runtime-entry';
		const later = (importer: string, to: string, moduleIds = [to, KIT_ENV]) =>
			(collectIslandDepModulepreloads as (...a: unknown[]) => { runtime_env: string | null })(
				bundle([chunk(RT, [CORE, ENTRY, PLUGIN], [LATER]), chunk(LATER, moduleIds)]),
				[],
				null,
				null,
				null,
				RT,
				null,
				'/pkg/core/dist/runtime/hydrate-core.js',
				(id: string) => (id === importer ? [to] : [])
			).runtime_env;
		expect(later(PLUGIN, '/app/plugin/reads.js')).toBe('boot');
		expect(later(PLUGIN, '/app/src/hooks.client.js'), 'app code a plugin loads').toBe('boot');
		expect(later(CORE, '/pkg/core/dist/runtime/hydrate-core.js')).toBe('lazy');
		expect(later(CORE, '/pkg/core/dist/runtime/router-nav.js')).toBe('lazy');
		expect(later(ENTRY, '/app/src/hooks.client.js'), 'the client hooks').toBe('lazy');
		expect(later(CORE, '/nm/devalue/index.js'), 'a group that puts it beside devalue').toBe('boot');
		expect(later(CORE, '/pkg/core/dist/runtime/interaction-replay.js')).toBe('boot');
		expect(later(CORE, '\0ogygia:boot/kit-env'), "beside the env's own reader").toBe('boot');
		expect(later(PLUGIN, '/app/plugin/other.js', ['/app/plugin/other.js'])).toBe(null);
	});

	test('an island without it reads none, and the server answers so; an unknown entry fails open', () => {
		const r = collectIslandDepModulepreloads(bundle([facade(['/app/src/lib/A.svelte'])]));
		expect(r.env[FACADE]).toBe(false);
		const server = island_deps_module(true, null);
		expect(server).toContain("lookup('env', entry");
		expect(server).toContain('return v === null ? true : v;');
		expect(
			/region_reads_env\(_entry\) \{ return true; \}/.test(island_deps_module(true, '/app'))
		).toBe(true);
		expect(
			/region_reads_env\(_entry\) \{ return false; \}/.test(island_deps_module(false, null))
		).toBe(true);
	});
});

describe('remotes map', () => {
	const CWD = '/app';
	const hash_of = (id: string) => remote_hash_of(id, CWD);
	const FOOTER = '/app/src/lib/footer.remote.ts';
	const SESSION = '/app/src/lib/session.remote.js';
	const chunk = (
		fileName: string,
		moduleIds: string[],
		imports: string[] = [],
		dynamicImports: string[] = []
	) => ({ type: 'chunk', fileName, moduleIds, imports, dynamicImports });
	const facade = (moduleIds: string[], imports: string[] = [], dynamicImports: string[] = []) =>
		chunk('_app/immutable/og-region.aaaaaaaaaaaa.js', moduleIds, imports, dynamicImports);
	const bundle = (chunks: ReturnType<typeof chunk>[]) =>
		Object.fromEntries(chunks.map((c) => [c.fileName, c]));

	describe('kit_remote_hash / remote_hash_of — Kit parity', () => {
		test('vectors observed on a real Kit build (`internals.id` = `${hash}/${name}`)', () => {
			// `src/lib/footer-v2/footer.remote.ts` → `1rczqrp/footerProps`; `src/lib/greetings.remote.ts`
			// → `bjveep/getGreeting` — both read off `<script type="application/ogygia-remote">` seeds.
			expect(kit_remote_hash('src/lib/footer-v2/footer.remote.ts')).toBe('1rczqrp');
			expect(kit_remote_hash('src/lib/greetings.remote.ts')).toBe('bjveep');
		});
		test('a remote module id hashes by its path relative to cwd, posix', () => {
			expect(remote_hash_of('/app/src/lib/footer-v2/footer.remote.ts', '/app')).toBe('1rczqrp');
			expect(remote_hash_of('/app/src/lib/footer-v2/footer.remote.ts', '/app/')).toBe('1rczqrp');
		});
		test('a `?query` suffix and Windows separators do not change the hash', () => {
			expect(remote_hash_of('/app/src/lib/footer-v2/footer.remote.ts?og-region', '/app')).toBe(
				'1rczqrp'
			);
			expect(remote_hash_of('C:\\app\\src\\lib\\footer-v2\\footer.remote.ts', 'C:\\app')).toBe(
				'1rczqrp'
			);
		});
		test('.remote.js / .mjs / .cjs / .mts count; anything else is not a remote', () => {
			expect(remote_hash_of('/app/src/x.remote.js', '/app')).toBe(
				kit_remote_hash('src/x.remote.js')
			);
			expect(remote_hash_of('/app/src/x.remote.mts', '/app')).toBe(
				kit_remote_hash('src/x.remote.mts')
			);
			expect(remote_hash_of('/app/src/x.remote.cjs', '/app')).toBe(
				kit_remote_hash('src/x.remote.cjs')
			);
			expect(remote_hash_of('/app/src/x.svelte', '/app')).toBeNull();
			expect(remote_hash_of('/app/src/remote.ts', '/app')).toBeNull();
			expect(remote_hash_of('/app/src/x.remote.ts.bak', '/app')).toBeNull();
		});
	});

	test('remote in the facade itself → listed', () => {
		const r = collectIslandDepModulepreloads(
			bundle([facade([FOOTER, '/app/src/lib/A.svelte'])]),
			[],
			hash_of
		);
		expect(r.remotes[FACADE]).toEqual([kit_remote_hash('src/lib/footer.remote.ts')]);
	});
	test('remote in a transitive STATIC dep chunk → listed', () => {
		const b = bundle([
			facade(['/app/src/lib/A.svelte'], ['_app/immutable/chunks/dep.js']),
			chunk(
				'_app/immutable/chunks/dep.js',
				['/app/src/lib/B.svelte'],
				['_app/immutable/chunks/leaf.js']
			),
			chunk('_app/immutable/chunks/leaf.js', [FOOTER])
		]);
		expect(collectIslandDepModulepreloads(b, [], hash_of).remotes[FACADE]).toEqual([
			kit_remote_hash('src/lib/footer.remote.ts')
		]);
	});
	test('remote behind a DYNAMIC import → listed (still this island\u2019s call), not preloaded', () => {
		const b = bundle([
			facade(['/app/src/lib/A.svelte'], [], ['_app/immutable/chunks/lazy.js']),
			chunk('_app/immutable/chunks/lazy.js', [FOOTER])
		]);
		const r = collectIslandDepModulepreloads(b, [], hash_of);
		expect(r.remotes[FACADE]).toEqual([kit_remote_hash('src/lib/footer.remote.ts')]);
		expect(r.js[FACADE]).toEqual([]); // the preload walk stays static-only
	});
	test('no remote anywhere in the closure → [] (present in the map: a known entry that calls nothing)', () => {
		const b = bundle([
			facade(['/app/src/lib/A.svelte'], ['_app/immutable/chunks/dep.js']),
			chunk('_app/immutable/chunks/dep.js', ['/app/src/lib/B.svelte'])
		]);
		const r = collectIslandDepModulepreloads(b, [], hash_of);
		expect(r.remotes[FACADE]).toEqual([]);
		expect(Object.keys(r.remotes)).toEqual([FACADE]);
	});
	test('several remotes → every one, deduped and sorted (byte-stable handoff)', () => {
		const b = bundle([
			facade([SESSION, FOOTER], ['_app/immutable/chunks/dep.js']),
			chunk('_app/immutable/chunks/dep.js', [`${FOOTER}?og-region`, SESSION])
		]);
		const r = collectIslandDepModulepreloads(b, [], hash_of);
		expect(r.remotes[FACADE]).toEqual(
			[
				kit_remote_hash('src/lib/footer.remote.ts'),
				kit_remote_hash('src/lib/session.remote.js')
			].sort()
		);
	});
	test('a phantom (non-emitted) import is skipped, a cycle terminates', () => {
		const b = bundle([
			facade([FOOTER], ['_app/immutable/chunks/gone.js', '_app/immutable/chunks/a.js']),
			chunk('_app/immutable/chunks/a.js', [], ['_app/immutable/chunks/b.js']),
			chunk('_app/immutable/chunks/b.js', [SESSION], ['_app/immutable/chunks/a.js'])
		]);
		const r = collectIslandDepModulepreloads(b, [], hash_of);
		expect(r.remotes[FACADE]).toEqual(
			[
				kit_remote_hash('src/lib/footer.remote.ts'),
				kit_remote_hash('src/lib/session.remote.js')
			].sort()
		);
	});
	test('no resolver given → every entry [] (the map still lists it)', () => {
		const r = collectIslandDepModulepreloads(bundle([facade([FOOTER])]));
		expect(r.remotes[FACADE]).toEqual([]);
	});
	test('a non-island chunk that imports a remote adds nothing to any island', () => {
		const b = bundle([
			facade(['/app/src/lib/A.svelte']),
			chunk('_app/immutable/entry/app.js', [FOOTER])
		]);
		expect(collectIslandDepModulepreloads(b, [], hash_of).remotes[FACADE]).toEqual([]);
	});

	test('at scale: 3 000 chunks, 300 facades, 60 remote modules, shared + dynamic + cyclic edges \u2014 exact vs a naive reference, fast', () => {
		// Deterministic LCG so a failure reproduces.
		let s = 20260914;
		const rnd = (n: number) => (s = (s * 1664525 + 1013904223) >>> 0) % n;
		const N = 3000;
		const files = Array.from({ length: N }, (_, i) =>
			i < 300
				? `_app/immutable/og-region.${i.toString(16).padStart(12, '0')}.js`
				: `_app/immutable/chunks/c${i}.js`
		);
		const remote_files = Array.from({ length: 60 }, (_, i) => `/app/src/lib/r${i}.remote.ts`);
		const b: Record<string, ReturnType<typeof chunk>> = {};
		for (let i = 0; i < N; i++) {
			const imports: string[] = [];
			const dyn: string[] = [];
			const fan = rnd(4);
			for (let k = 0; k < fan; k++) (rnd(3) === 0 ? dyn : imports).push(files[rnd(N)]);
			if (rnd(50) === 0) imports.push('_app/immutable/chunks/phantom.js'); // not emitted
			const mods = [`/app/src/lib/m${i}.svelte`];
			if (rnd(6) === 0) mods.push(remote_files[rnd(60)] + (rnd(2) ? '?og-region' : ''));
			b[files[i]] = chunk(files[i], mods, imports, dyn);
		}
		// naive reference: BFS over imports + dynamicImports, collect remote hashes
		const reference = (start: string): string[] => {
			const seen = new Set([start]);
			const q = [start];
			const out = new Set<string>();
			while (q.length) {
				const f = q.shift()!;
				const c = b[f];
				if (!c) continue;
				for (const id of c.moduleIds) {
					const h = hash_of(id);
					if (h) out.add(h);
				}
				for (const n of [...c.imports, ...c.dynamicImports])
					if (b[n] && !seen.has(n)) {
						seen.add(n);
						q.push(n);
					}
			}
			return [...out].sort();
		};
		const t0 = performance.now();
		const r = collectIslandDepModulepreloads(b, [], hash_of);
		const ms = performance.now() - t0;
		expect(Object.keys(r.remotes).length).toBe(300);
		for (let i = 0; i < 300; i++) expect(r.remotes[`/${files[i]}`]).toEqual(reference(files[i]));
		expect(ms).toBeLessThan(2000);
		// and the static-only preload walk never lists a dynamic-only chunk
		for (let i = 0; i < 300; i++)
			for (const d of r.js[`/${files[i]}`]) expect(b[d.slice(1)].type).toBe('chunk');
	});

	describe('the virtual module off the production server', () => {
		test('the client leg answers none for every reader', async () => {
			const m = await load_module(island_deps_module(false, null));
			expect(m.region_reads_page('/e/a.js')).toBe(false);
			expect(m.region_css('/e/a.js')).toEqual([]);
			expect(m.entry_location('/e/a.js')).toBeNull();
		});
		test('dev links a region by its module url, always seeds the page, and an identity is its own location', async () => {
			const m = await load_module(island_deps_module(true, '/app'));
			expect(m.region_css('/src/lib/A.svelte')).toEqual(['/src/lib/A.svelte']);
			expect(m.region_css('')).toEqual([]);
			expect(m.region_reads_page('/src/lib/A.svelte')).toBe(true);
			expect(m.entry_location('/src/lib/A.svelte')).toBe('/src/lib/A.svelte');
		});
	});

	describe('the virtual module\u2019s region_remotes', () => {
		test('client leg → null (unused there)', () => {
			const m = ISLAND_REMOTES_FN_RE.exec(island_deps_module(false, null));
			expect(m?.[1]).toContain('return null');
		});
		test('dev → null (fail-open: no chunk closure to consult)', () => {
			const m = ISLAND_REMOTES_FN_RE.exec(island_deps_module(true, '/app'));
			expect(m?.[1]).toContain('return null');
		});
		test('prod SSR → reads the handoff\u2019s `remotes` map, null for a missing map or unknown entry', async () => {
			const m = await with_handoff({ remotes: { '/e/a.js': ['r1'], '/e/b.js': 'nope' } });
			expect(m.region_remotes('/e/a.js')).toEqual(['r1']);
			expect(m.region_remotes('/e/b.js')).toBeNull();
			expect(m.region_remotes('/e/c.js')).toBeNull();
			expect((await with_handoff({})).region_remotes('/e/a.js')).toBeNull();
		});
	});
});

// THE HANDOFF READ (production server): a handoff it cannot find or read is said, and a read that
// failed is never kept.
describe('the virtual module’s handoff read', () => {
	/** The server module beside its own handoff file (its first candidate), not inlined. */
	const beside = async () => {
		const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'og-handoff-')));
		const file = path.join(dir, 'region-deps.mjs');
		fs.writeFileSync(file, island_deps_module(true, null, '.no-such-out-dir'));
		const handoff = path.join(dir, 'og-region-deps.json');
		return { m: await import(file), handoff };
	};

	test('no handoff anywhere: its problem names every path it tried', async () => {
		const { m, handoff } = await beside();
		expect(m.region_css('/e/a.js')).toEqual([]);
		const p = m.handoff_problem();
		expect(p?.kind).toBe('missing');
		expect(p?.tried).toContain(handoff);
	});

	test('a handoff that does not parse is said, and not kept: the next read finds the fixed one', async () => {
		const { m, handoff } = await beside();
		fs.writeFileSync(handoff, '{ "css": ');
		expect(m.region_css('/e/a.js')).toEqual([]);
		expect(m.handoff_problem()?.kind).toBe('unreadable');
		fs.writeFileSync(handoff, JSON.stringify({ css: { '/e/a.js': ['/a.css'] } }));
		expect(m.region_css('/e/a.js')).toEqual(['/a.css']);
		expect(m.handoff_problem()).toBeNull();
	});

	test('an inlined handoff has no problem', async () => {
		expect((await with_handoff({})).handoff_problem()).toBeNull();
	});
});

// INLINE REGION CSS: the text of region sheets under Kit's `inlineStyleThreshold`, keyed by href.
describe('collect_inline_css', () => {
	const bundle = {
		'_app/immutable/assets/Tiny.abc.css': {
			type: 'asset',
			fileName: '_app/immutable/assets/Tiny.abc.css',
			source: '.t{color:red}'
		},
		'_app/immutable/assets/Big.def.css': {
			type: 'asset',
			fileName: '_app/immutable/assets/Big.def.css',
			source: `.b{${'x'.repeat(600)}}`
		},
		'_app/immutable/assets/Bytes.ghi.css': {
			type: 'asset',
			fileName: '_app/immutable/assets/Bytes.ghi.css',
			source: new TextEncoder().encode('.u{content:"é"}')
		},
		'_app/immutable/assets/Closes.jkl.css': {
			type: 'asset',
			fileName: '_app/immutable/assets/Closes.jkl.css',
			source: '.c{content:"</style>"}'
		},
		'_app/immutable/og-region.aaaaaaaaaaaa.js': {
			type: 'chunk',
			fileName: '_app/immutable/og-region.aaaaaaaaaaaa.js'
		}
	};
	const hrefs = [
		'/_app/immutable/assets/Tiny.abc.css',
		'/_app/immutable/assets/Big.def.css',
		'/_app/immutable/assets/Bytes.ghi.css',
		'/_app/immutable/assets/Closes.jkl.css',
		'/_app/immutable/assets/Missing.css',
		'/_app/immutable/og-region.aaaaaaaaaaaa.js'
	];

	test('keeps the text of sheets under the threshold, keyed by their public href', () => {
		const out = collect_inline_css(bundle, hrefs, 400);
		expect(out).toEqual({
			'/_app/immutable/assets/Tiny.abc.css': '.t{color:red}',
			'/_app/immutable/assets/Bytes.ghi.css': '.u{content:"é"}'
		});
	});

	test('over the threshold, not an asset, missing, or able to close its own <style>: linked, not inlined', () => {
		const out = collect_inline_css(bundle, hrefs, 400);
		expect(out).not.toHaveProperty('/_app/immutable/assets/Big.def.css');
		expect(out).not.toHaveProperty('/_app/immutable/og-region.aaaaaaaaaaaa.js');
		expect(out).not.toHaveProperty('/_app/immutable/assets/Missing.css');
		expect(out).not.toHaveProperty('/_app/immutable/assets/Closes.jkl.css');
	});

	test('the threshold is Kit’s unit (String.length, strictly smaller), and 0 / absent means never inline', () => {
		// '.u{content:"é"}' is 15 code units (16 bytes — bytes are NOT the unit)
		expect(collect_inline_css(bundle, hrefs, 15)).not.toHaveProperty(
			'/_app/immutable/assets/Bytes.ghi.css'
		);
		expect(collect_inline_css(bundle, hrefs, 16)).toHaveProperty(
			'/_app/immutable/assets/Bytes.ghi.css'
		);
		expect(collect_inline_css(bundle, hrefs, 0)).toEqual({});
		expect(collect_inline_css(bundle, hrefs, Number.NaN)).toEqual({});
	});

	test('the virtual module exposes region_css_inline on every leg (null where nothing is kept)', async () => {
		for (const src of [island_deps_module(false, null), island_deps_module(true, '/app')])
			expect((await load_module(src)).region_css_inline('/a.css')).toBeNull();
		const m = await with_handoff({ css_inline: { '/a.css': 'a{}', '/n.css': 5 } });
		expect(m.region_css_inline('/a.css')).toBe('a{}');
		expect(m.region_css_inline('/n.css')).toBeNull();
		expect(m.region_css_inline('/b.css')).toBeNull();
	});
});

describe('islandDepsHandoffPath', () => {
	test('is under Kit outDir (`.svelte-kit` by default, whatever the app configured otherwise)', () => {
		expect(islandDepsHandoffPath('/app/.svelte-kit')).toBe('/app/.svelte-kit/og-region-deps.json');
		expect(islandDepsHandoffPath('/app/.svelte-kit-v2')).toBe(
			'/app/.svelte-kit-v2/og-region-deps.json'
		);
	});
});
