// The plugin's answers, as core asks for them (`PageReads`): a module is read once, a helper call
// is unknown until `settle` follows it, an unpinned read is `'unknown'` with its reason, and the
// dev answer for a set of files matches what the build would say.
import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import type { BuildContext, PageReads, PluginDefinition } from '@ogygia/compiler/vite';
import { page_reads } from '../src/index.ts';
import { datashake } from '../src/vite.ts';

const files: Record<string, string> = {
	'/app/src/lib/A.svelte': dedent`
		<script>
			import { page } from '$app/state';
			import { lang } from '$lib/lang';
		</script>
		<p>{page.data.user} {lang(page)}</p>
	`,
	'/app/src/lib/lang.ts': dedent`
		export function lang(p) { return p.data._locale; }
	`,
	'/app/src/lib/B.ts': dedent`
		import { page } from '$app/state';
		export const all = { ...page.data };
	`,
	'/app/src/lib/C.ts': `export const c = 1;`,
	'/app/src/lib/D.css': `import '$app/state';`
};
const read = (f: string) => files[f] ?? null;
const KIT_STATE = '/app/node_modules/@sveltejs/kit/src/runtime/app/state/index.js';
const resolve = async (spec: string) =>
	spec === '$lib/lang'
		? { id: '/app/src/lib/lang.ts' }
		: spec === '$app/state'
			? { id: KIT_STATE }
			: null;

describe('page_reads', () => {
	it('a helper call is unknown until settled, then folds in its keys', async () => {
		const r = page_reads(read);
		r.module('/app/src/lib/A.svelte', files['/app/src/lib/A.svelte']);
		expect(r.keys('/app/src/lib/A.svelte')).toBe('unknown');
		await r.settle(resolve);
		expect([...(r.keys('/app/src/lib/A.svelte') as Set<string>)].sort()).toEqual([
			'_locale',
			'user'
		]);
		expect(r.why('/app/src/lib/A.svelte')).toBeNull();
	});

	it("an unpinned read is 'unknown' with its line; a module that never reads the page is null", () => {
		const r = page_reads(read);
		for (const f of ['/app/src/lib/B.ts', '/app/src/lib/C.ts', '/app/src/lib/D.css'])
			r.module(f, files[f]);
		expect(r.keys('/app/src/lib/B.ts')).toBe('unknown');
		expect(r.why('/app/src/lib/B.ts')).toMatchObject({ line: 2 });
		expect(r.keys('/app/src/lib/C.ts')).toBeNull();
		// (not a script or a component: never read)
		expect(r.keys('/app/src/lib/D.css')).toBeNull();
		expect(r.keys('/app/src/lib/never-seen.ts')).toBeNull();
	});

	it('a server render that reads page.params, page.route or a page.data key (through a helper too) needs the page; one that reads only page.url does not', async () => {
		const routed: Record<string, string> = {
			'/app/src/lib/Params.svelte': dedent`
				<script>
					import { page } from '$app/state';
				</script>
				<p>{page.params.slug}</p>
			`,
			'/app/src/lib/Route.svelte': dedent`
				<script>
					import { page } from '$app/stores';
				</script>
				<p>{$page.route.id}</p>
			`,
			'/app/src/lib/Helper.svelte': dedent`
				<script>
					import { page } from '$app/state';
					import { slug } from '$lib/slug';
				</script>
				<p>{slug(page)}</p>
			`,
			'/app/src/lib/slug.ts': `export function slug(p) { return p.params.slug; }`,
			'/app/src/lib/Url.svelte': dedent`
				<script>
					import { page } from '$app/state';
					import { lang } from '$lib/lang';
				</script>
				<p>{page.url.pathname} {page.status} {lang(page)}</p>
			`,
			'/app/src/lib/UrlOnly.svelte': dedent`
				<script>
					import { page } from '$app/state';
				</script>
				<p>{page.url.pathname} {page.status}</p>
			`
		};
		const all = { ...files, ...routed };
		const r = page_reads((f) => all[f] ?? null);
		for (const [f, code] of Object.entries(routed)) r.module(f, code);
		await r.settle(async (spec) =>
			spec === '$lib/slug' ? { id: '/app/src/lib/slug.ts' } : resolve(spec)
		);
		expect(r.server('/app/src/lib/Params.svelte')).toBe(true);
		expect(r.server('/app/src/lib/Route.svelte')).toBe(true);
		expect(r.server('/app/src/lib/Helper.svelte')).toBe('unknown');
		expect(r.server('/app/src/lib/Url.svelte')).toBe('unknown');
		expect(r.server('/app/src/lib/UrlOnly.svelte')).toBe(false);
		expect(r.server('/app/src/lib/never-seen.ts')).toBeNull();
	});

	it("a page taken under a spelling of Kit's page module the analysis does not read makes the module's keys unknown, with why", async () => {
		const spelled: Record<string, string> = {
			'/app/src/lib/Two.svelte': dedent`
				<script>
					import { page } from '$app/state';
					import { page as same } from '$kit-state';
				</script>
				<p>{page.data.user} {same.data.locale}</p>
			`,
			'/app/src/lib/Busy.svelte': dedent`
				<script>
					import { navigating } from '$app/state';
					import { format } from '$lib/format';
				</script>
				<p>{format(navigating)}</p>
			`,
			'/app/src/lib/Picked.svelte': dedent`
				<script>
					import { navigating } from '$app/state';
					let { name } = $props();
					const picked = import(name);
				</script>
				<p>{navigating ? '' : picked}</p>
			`
		};
		const r = page_reads((f) => spelled[f] ?? null);
		for (const [f, code] of Object.entries(spelled)) r.module(f, code);
		await r.settle(async (spec) =>
			spec === '$app/state' || spec === '$kit-state'
				? { id: KIT_STATE }
				: spec === '$app/stores'
					? { id: '/app/node_modules/@sveltejs/kit/src/runtime/app/stores.js' }
					: spec === '$lib/format'
						? { id: '/app/src/lib/format.ts' }
						: null
		);
		expect(r.keys('/app/src/lib/Two.svelte')).toBe('unknown');
		expect(r.why('/app/src/lib/Two.svelte')?.why).toContain('$kit-state');
		expect(r.keys('/app/src/lib/Busy.svelte')).toBeNull();
		expect(r.keys('/app/src/lib/Picked.svelte')).toBeNull();
	});

	it('an import of an id a plugin already resolved (a virtual module) is accounted for without resolving it again', async () => {
		const code = dedent`
			import { page } from '$app/state';
			import { seed } from '\0ogygia:server';
			export const here = () => (page.url.pathname ? seed : null);
		`;
		const r = page_reads(() => code);
		r.module('/app/src/lib/here.ts', code);
		await r.settle(async (specifier) => (specifier.startsWith('\0') ? null : resolve(specifier)));
		expect(r.keys('/app/src/lib/here.ts')).toEqual(new Set());
	});

	it("dev: the files' keys together, a helper followed; an unresolved helper is unknown with why", async () => {
		const r = page_reads(read);
		expect(await r.dev(['/app/src/lib/A.svelte', '/app/src/lib/C.ts'], resolve)).toEqual({
			keys: expect.arrayContaining(['_locale', 'user']),
			why: []
		});
		const lost = await r.dev(['/app/src/lib/A.svelte'], async () => null);
		expect(lost.keys).toBe('unknown');
		expect(lost.why[0].why).toContain('lang()');
		expect(await r.dev(['/app/src/lib/C.ts'], resolve)).toEqual({ keys: null, why: [] });
	});
});

describe('datashake()', () => {
	it('registers one seed-shaping answer with the build', () => {
		const plugin = datashake();
		expect(plugin.name).toBe('@ogygia/datashake');
		const definition = (plugin as unknown as Record<symbol, PluginDefinition>)[
			Symbol.for('ogygia.plugin')
		];
		const got: PageReads[] = [];
		definition.build!({
			pageReads: (r: PageReads) => got.push(r)
		} as Partial<BuildContext> as BuildContext);
		expect(got).toHaveLength(1);
		expect(typeof got[0].keys).toBe('function');
	});
});
