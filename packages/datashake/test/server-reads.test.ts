import { describe, expect, test } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import {
	CompileCtx,
	Compiler,
	Program,
	normalize_import_keys,
	type CompileCtxInit
} from '@ogygia/compiler';
import type { PageReads } from '@ogygia/compiler/vite';
import { page_reads } from '../src/index.ts';

const PLACEHOLDER =
	'(() => { try { return JSON.parse("__OGYGIA_PAGE_DATA_READS__"); } catch { return null; } })()';
const KIT_RUNTIME = '/app/node_modules/@sveltejs/kit/src/runtime/';
const KIT_STATE = `${KIT_RUNTIME}app/state/index.js`;

/** The build's resolver as far as these files need it: Kit's page module, and `./secret.ts`. */
async function resolve(specifier: string): Promise<{ id: string } | null> {
	if (specifier === '$app/state') return { id: KIT_STATE };
	if (specifier === './secret.ts') return { id: '/app/secret.ts' };
	return null;
}

const files: Record<string, string> = {
	'/app/ServerSide.svelte': dedent`
		<script>
			import { page } from '$app/state';
			const v = typeof window === 'undefined' ? page.data.secret : null;
		</script>
		<p>{v}</p>
	`,
	'/app/ServerSsr.svelte': dedent`
		<script>
			import { page } from '$app/state';
			let v = null;
			if (import.meta.env.SSR) v = page.data.secret;
		</script>
		<p>{v}</p>
	`,
	'/app/ClientSide.svelte': dedent`
		<script>
			import { page } from '$app/state';
			const v = typeof window !== 'undefined' && page.data.theme;
		</script>
		<p>{v}</p>
	`,
	'/app/Both.svelte': dedent`
		<script>
			import { page } from '$app/state';
		</script>
		<p>{page.data.user}</p>
	`,
	'/app/ClientSsr.svelte': dedent`
		<script>
			import { page } from '$app/state';
			const v = !import.meta.env.SSR && page.data.theme;
		</script>
		<p>{v}</p>
	`,
	'/app/ServerHelper.svelte': dedent`
		<script>
			import { page } from '$app/state';
			import { secret_of } from './secret.ts';
			const v = import.meta.env.SSR ? secret_of(page) : null;
		</script>
		<p>{v}</p>
	`,
	'/app/secret.ts': 'export function secret_of(p) { return p.data.secret; }\n',
	'/app/HoleWithIsland.svelte': dedent`
		<script>
			import ClientIsland from './ClientIsland.svelte';
		</script>
		<ClientIsland />
	`,
	'/app/ClientIsland.svelte': dedent`
		<script>
			import { page } from '$app/state';
			const theme = import.meta.env.SSR ? 'light' : page.data.theme;
		</script>
		<p>{theme}</p>
	`,
	'/app/ServerParams.svelte': dedent`
		<script>
			import { page } from '$app/state';
			let v = null;
			if (import.meta.env.SSR) v = page.params.slug;
		</script>
		<p>{v}</p>
	`
};

const HOLES: Record<string, string> = {
	aaaaaaaaaaaa: '/app/ServerSide.svelte',
	bbbbbbbbbbbb: '/app/ServerSsr.svelte',
	cccccccccccc: '/app/ClientSide.svelte',
	dddddddddddd: '/app/Both.svelte',
	eeeeeeeeeeee: '/app/ClientSsr.svelte',
	ffffffffffff: '/app/ServerHelper.svelte',
	gggggggggggg: '/app/ServerParams.svelte',
	hhhhhhhhhhhh: '/app/HoleWithIsland.svelte'
};

const IMPORTS: Readonly<Record<string, readonly string[]>> = {
	'/app/HoleWithIsland.svelte': ['/app/ClientIsland.svelte']
};

function server_answer(reads: PageReads): Record<string, boolean | string[]> {
	const program = new Program({ forms: true, router: true });
	for (const [iid, component] of Object.entries(HOLES)) {
		const vp = `\0ogygia:region/entry/${iid}`;
		program.by_id.set(iid, vp);
		program.registry.set(vp, { server: true, componentPath: component } as never);
	}
	const init: Partial<CompileCtxInit> = {
		root: '/app',
		presets: {},
		import_keys: normalize_import_keys(undefined),
		resolve_alias: [],
		page_reads: {
			module: (id, code) => reads.module(id, code),
			keys: (id) => reads.keys(id),
			server: (id) => reads.server(id),
			server_keys: (id) => reads.server_keys?.(id) ?? 'unknown',
			why: (id) => reads.why(id)
		}
	};
	const compiler = new Compiler(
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
	const graph = (id: string) =>
		Object.hasOwn(files, id)
			? { importedIds: [...(IMPORTS[id] ?? [])], dynamicallyImportedIds: [] }
			: null;
	const out = compiler.relocate(
		PLACEHOLDER,
		{
			server: true,
			relocated: new Map(),
			late_server_regions: new Map(),
			page_reads: null,
			kit: { pages: new Set([KIT_STATE]), runtime: KIT_RUNTIME }
		} as never,
		{
			graph,
			module_ids: () => Object.keys(files),
			rendered: () => true,
			note_page_reads: () => {},
			chunk_file: 'manifest.js',
			file_name: String,
			facade_file: () => undefined
		} as never
	);
	const literal = /JSON\.parse\(("(?:[^"\\]|\\.)*")\)/.exec(out!.code)![1];
	return JSON.parse(JSON.parse(literal)) as Record<string, boolean | string[]>;
}

describe('a hole’s page lookup follows what its server render reads', () => {
	test('a read either side runs needs the lookup: the server render’s, or the client run’s that the facts tail carries; the client seed keeps only what the client reads', async () => {
		const r = page_reads((f) => files[f] ?? null);
		for (const [f, code] of Object.entries(files)) r.module(f, code);
		expect(server_answer(r)).toMatchObject({
			aaaaaaaaaaaa: true,
			bbbbbbbbbbbb: true,
			dddddddddddd: true,
			eeeeeeeeeeee: true
		});
		await r.settle(resolve);
		expect(r.keys('/app/ServerSide.svelte')).toEqual(new Set());
		expect(r.keys('/app/ServerSsr.svelte')).toEqual(new Set());
		expect(r.keys('/app/ClientSide.svelte')).toEqual(new Set(['theme']));
		expect(r.keys('/app/ClientSsr.svelte')).toEqual(new Set(['theme']));
		expect(r.keys('/app/Both.svelte')).toEqual(new Set(['user']));
	});

	test('a server with a global window of its own runs a `typeof window` branch, so the server answer trusts only import.meta.env.SSR', async () => {
		const r = page_reads((f) => files[f] ?? null);
		for (const [f, code] of Object.entries(files)) r.module(f, code);
		await r.settle(resolve);
		expect(server_answer(r).cccccccccccc).toEqual(['theme']);
		expect(r.server('/app/ClientSide.svelte')).toBe(true);
	});

	test('the server answer is read before settle, as the server leg builds first: a hole that hands the page to a helper looks its page up', async () => {
		const r = page_reads((f) => files[f] ?? null);
		for (const [f, code] of Object.entries(files)) r.module(f, code);
		expect(server_answer(r).ffffffffffff).toBe(true);
		await r.settle(resolve);
		expect(r.keys('/app/ServerHelper.svelte')).toEqual(new Set());
	});

	test('page.params read only in a server-only branch needs the lookup', async () => {
		const r = page_reads((f) => files[f] ?? null);
		for (const [f, code] of Object.entries(files)) r.module(f, code);
		await r.settle(resolve);
		expect(server_answer(r).gggggggggggg).toEqual([]);
		expect(r.keys('/app/ServerParams.svelte')).toEqual(new Set());
	});

	test('a hole whose island reads page.data only in a client branch still looks its page up, so its facts tail carries the key', async () => {
		const r = page_reads((f) => files[f] ?? null);
		for (const [f, code] of Object.entries(files)) r.module(f, code);
		expect(server_answer(r).hhhhhhhhhhhh).toBe(true);
		await r.settle(resolve);
		expect(r.keys('/app/ClientIsland.svelte')).toEqual(new Set(['theme']));
		expect(server_answer(r).hhhhhhhhhhhh).toEqual(['theme']);
	});
});
