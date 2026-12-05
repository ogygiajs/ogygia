// The build's answer to "does this server region read its page" (core's `region_reads_page_data`),
// made by the compiler from datashake's real reads of each module's source: a region that reads
// none of `page.data`, `page.params` and `page.route` skips its page lookup.
import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import {
	CompileCtx,
	Compiler,
	Program,
	normalize_import_keys,
	type CompileCtxInit
} from '@ogygia/compiler';
import { page_reads } from '../src/index.ts';

const KIT_STATE = '/app/node_modules/@sveltejs/kit/src/runtime/app/state/index.js';
const KIT_STATE_SERVER = '/app/node_modules/@sveltejs/kit/src/runtime/app/state/server.js';
const PLACEHOLDER =
	'(() => { try { return JSON.parse("__OGYGIA_PAGE_DATA_READS__"); } catch { return null; } })()';

type Module = { code: string; imports?: string[] };

/** The answer for each region (`iid → component`), with each module's source read by datashake and
 *  the graph made of each module's `imports`. */
async function answer(
	regions: Record<string, string>,
	modules: Record<string, Module>
): Promise<Record<string, boolean | string[]> | null> {
	const reads = page_reads((f) => modules[f]?.code ?? null);
	for (const [id, m] of Object.entries(modules)) reads.module(id, m.code);
	await reads.settle(async (specifier) => {
		if (specifier === '$app/state') return { id: KIT_STATE };
		if (specifier === '$kit-server') return { id: KIT_STATE_SERVER };
		const lib = specifier.replace(/^\$lib\//, '/app/src/lib/');
		const id = [lib, `${lib}.ts`, `${lib}.svelte`].find((f) => f in modules);
		return id ? { id } : null;
	});
	const program = new Program({ forms: true, router: true });
	for (const [iid, component] of Object.entries(regions)) {
		const vp = `\0ogygia:region/entry/${iid}`;
		program.by_id.set(iid, vp);
		program.registry.set(vp, { server: true, componentPath: component } as never);
	}
	const ctx = new CompileCtx({
		root: '/app',
		presets: {},
		import_keys: normalize_import_keys(undefined),
		resolve_alias: [],
		page_reads: reads
	} as Partial<CompileCtxInit> as CompileCtxInit);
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
	const graph: Record<string, Module> = {
		...modules,
		[KIT_STATE]: { code: '' },
		[KIT_STATE_SERVER]: { code: '' }
	};
	const out = new Compiler(program, profiler, ctx).relocate(
		PLACEHOLDER,
		{
			server: true,
			relocated: new Map(),
			late_server_regions: new Map(),
			page_reads: null,
			kit: { pages: new Set([KIT_STATE]), runtime: '/app/node_modules/@sveltejs/kit/src/runtime/' }
		},
		{
			graph: (id) =>
				id in graph ? { importedIds: graph[id].imports ?? [], dynamicallyImportedIds: [] } : null,
			module_ids: () => Object.keys(graph),
			rendered: () => true,
			chunk_file: 'manifest.js',
			file_name: String,
			facade_file: () => undefined
		}
	);
	const literal = /JSON\.parse\(("(?:[^"\\]|\\.)*")\)/.exec(out!.code);
	return literal
		? (JSON.parse(JSON.parse(literal[1]) as string) as Record<string, boolean | string[]>)
		: null;
}

describe("the build's page.data keys, from datashake's reads", () => {
	it('a region answers the keys its server render and its client read, from every module of its tree', async () => {
		expect(
			await answer(
				{ aaaaaaaaaaaa: '/app/src/lib/Header.svelte' },
				{
					'/app/src/lib/Header.svelte': {
						code: dedent`
							<script>
								import { page } from '$app/state';
								import { who } from '$lib/who';
							</script>
							<p>{page.data.locale}{who()}</p>
						`,
						imports: [KIT_STATE, '/app/src/lib/who.ts']
					},
					'/app/src/lib/who.ts': {
						code: dedent`
							import { page } from '$app/state';
							export const who = () => (typeof window === 'undefined' ? page.data.user : '');
						`,
						imports: [KIT_STATE]
					}
				}
			)
		).toEqual({ aaaaaaaaaaaa: ['locale', 'user'] });
	});

	it('a region whose server render reads only page.params answers no keys: its lookup runs no load', async () => {
		expect(
			await answer(
				{ aaaaaaaaaaaa: '/app/src/lib/Slug.svelte' },
				{
					'/app/src/lib/Slug.svelte': {
						code: dedent`
							<script>
								import { page } from '$app/state';
							</script>
							<p>{page.params.slug}</p>
						`,
						imports: [KIT_STATE]
					}
				}
			)
		).toEqual({ aaaaaaaaaaaa: [] });
	});

	it('a region reading page.data by a key it cannot pin answers that its keys are not known', async () => {
		expect(
			await answer(
				{ aaaaaaaaaaaa: '/app/src/lib/Any.svelte' },
				{
					'/app/src/lib/Any.svelte': {
						code: dedent`
							<script>
								import { page } from '$app/state';
								let { k } = $props();
							</script>
							<p>{page.data[k]}</p>
						`,
						imports: [KIT_STATE]
					}
				}
			)
		).toEqual({ aaaaaaaaaaaa: true });
	});
});

describe("the build's answer, from datashake's reads", () => {
	it("a region whose read keys are pinned but that also takes the page from another module of Kit's page state reads its page", async () => {
		expect(
			await answer(
				{ aaaaaaaaaaaa: '/app/src/lib/Url.svelte' },
				{
					'/app/src/lib/Url.svelte': {
						code: dedent`
							<script>
								import { page } from '$app/state';
								import { page as server_page } from '$kit-server';
							</script>
							<p>{page.url.pathname}{server_page.data.user}</p>
						`,
						imports: [KIT_STATE, KIT_STATE_SERVER]
					}
				}
			)
		).toEqual({ aaaaaaaaaaaa: true });
	});

	it('a region whose tree imports only `navigating` from $app/state still reads its page: the import alone counts', async () => {
		expect(
			await answer(
				{ aaaaaaaaaaaa: '/app/src/lib/Spinner.svelte' },
				{
					'/app/src/lib/Spinner.svelte': {
						code: dedent`
							<script>
								import { busy } from '$lib/busy';
							</script>
							<p>{busy() ? 'busy' : 'idle'}</p>
						`,
						imports: ['/app/src/lib/busy.ts']
					},
					'/app/src/lib/busy.ts': {
						code: dedent`
							import { navigating } from '$app/state';
							export const busy = () => navigating.to !== null;
						`,
						imports: [KIT_STATE]
					}
				}
			)
		).toEqual({ aaaaaaaaaaaa: true });
	});

	it('a region whose tree reads a page.data key, or takes the page store as a namespace, reads its page', async () => {
		expect(
			await answer(
				{ aaaaaaaaaaaa: '/app/src/lib/Locale.svelte', bbbbbbbbbbbb: '/app/src/lib/All.svelte' },
				{
					'/app/src/lib/Locale.svelte': {
						code: dedent`
							<script>
								import { page, navigating } from '$app/state';
							</script>
							<p>{page.data.locale} {navigating.to}</p>
						`,
						imports: [KIT_STATE]
					},
					'/app/src/lib/All.svelte': {
						code: dedent`
							<script>
								import * as app from '$app/state';
							</script>
							<p>{app.navigating.to}</p>
						`,
						imports: [KIT_STATE]
					}
				}
			)
		).toEqual({ aaaaaaaaaaaa: ['locale'], bbbbbbbbbbbb: true });
	});
});
