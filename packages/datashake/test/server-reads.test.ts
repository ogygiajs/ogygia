// The server's answer (does a hole's tree read the page, so its render needs the page lookup) is
// about the SERVER render: a read the server runs counts even where the client seed never runs it,
// and a read only the client runs does not (#2388). Datashake's answers through the compiler's
// relocation, as a build patches the server manifest.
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
	`
};

const HOLES: Record<string, string> = {
	aaaaaaaaaaaa: '/app/ServerSide.svelte',
	bbbbbbbbbbbb: '/app/ServerSsr.svelte',
	cccccccccccc: '/app/ClientSide.svelte',
	dddddddddddd: '/app/Both.svelte'
};

function server_answer(reads: PageReads): Record<string, boolean> {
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
		page_reads: reads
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
		Object.hasOwn(files, id) ? { importedIds: [], dynamicallyImportedIds: [] } : null;
	const out = compiler.relocate(
		PLACEHOLDER,
		{ server: true, relocated: new Map(), late_server_regions: new Map() } as never,
		{
			graph,
			module_ids: () => Object.keys(files),
			chunk_file: 'manifest.js',
			file_name: String,
			facade_file: () => undefined
		} as never
	);
	const literal = /JSON\.parse\(("(?:[^"\\]|\\.)*")\)/.exec(out!.code)![1];
	return JSON.parse(JSON.parse(literal)) as Record<string, boolean>;
}

describe('a hole’s page lookup follows what its server render reads', () => {
	test('a read only the server runs needs the lookup; one only the client runs does not; the client seed keeps only what the client reads', async () => {
		const r = page_reads((f) => files[f] ?? null);
		for (const [f, code] of Object.entries(files)) r.module(f, code);
		await r.settle(async () => null);
		expect(server_answer(r)).toEqual({
			aaaaaaaaaaaa: true,
			bbbbbbbbbbbb: true,
			cccccccccccc: false,
			dddddddddddd: true
		});
		expect(r.keys('/app/ServerSide.svelte')).toEqual(new Set());
		expect(r.keys('/app/ServerSsr.svelte')).toEqual(new Set());
		expect(r.keys('/app/ClientSide.svelte')).toEqual(new Set(['theme']));
		expect(r.keys('/app/Both.svelte')).toEqual(new Set(['user']));
	});
});
