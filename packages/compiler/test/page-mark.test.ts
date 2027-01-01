// THE PAGE MARK (link/runtime-entry.ts `page`): the page seed, the page store and the MPA navigation
// handle ship only when island code can reach Kit's page world. The prescan's island-closure walk
// decides, and it must fail OPEN: a miss would hand an island an empty `page.data` (the server still
// ships a seed for it), so anything the walk cannot follow counts as a reader.
import { describe, test, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Compiler, Program, CompileCtx, normalize_import_keys } from '../src/index.ts';
import {
	generateRuntimeFlagsSource,
	resolveFeatures,
	type RuntimeMarks
} from '../src/link/runtime-entry.ts';
import { partial_ctx_init } from './_compile-ctx.ts';
import { dedent, F_FRAMES } from '@ogygia/core/contract';

/** Whether generated runtime flags hold the frames feature's bit. */
const frames_bit = (flags: string): boolean =>
	(Number(/HAS = (\d+);/.exec(flags)![1]) & F_FRAMES) !== 0;

const roots: string[] = [];
afterEach(() => {
	for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true });
});

function marks_for(island: string, extra: Record<string, string> = {}, init: object = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'og-page-mark-'));
	roots.push(root);
	const files: Record<string, string> = {
		'src/routes/+layout.ts': 'export const csr = false;\n',
		'src/routes/+page.svelte': `${dedent`
			<script>
				import Island from '$lib/Island.svelte' with { wake: 'load' };
			</script>
			<Island />
		`}\n`,
		'src/lib/Island.svelte': island,
		...extra
	};
	for (const [rel, src] of Object.entries(files)) {
		const abs = path.join(root, rel);
		fs.mkdirSync(path.dirname(abs), { recursive: true });
		fs.writeFileSync(abs, src);
	}
	const program = new Program({ forms: false, router: false });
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
		program,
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
				...init
			})
		)
	);
	compiler.prescan();
	return program.runtime_marks;
}

const script = (imports: string) =>
	`${dedent`
	<script>
	${imports}
	</script>
	<button>x</button>
`}\n`;

describe('page mark', () => {
	test('an island importing only Svelte, local helpers and assets reads no page', () => {
		const marks = marks_for(
			script(
				`	import { untrack } from 'svelte';
	import { fly } from 'svelte/transition';
	import { n } from './helper';
	import './island.css';
	import { dev } from '$app/environment';`
			),
			{ 'src/lib/helper.ts': `export const n = 1;\n`, 'src/lib/island.css': `p {}\n` }
		);
		expect(marks.page).toBe(false);
		const features = resolveFeatures(marks);
		expect(features).not.toContain('page');
		expect(features).not.toContain('mpa-nav');
	});

	test("$app/env/public reads no page: Kit's public env ships on its own ask", () => {
		expect(marks_for(script(`\timport { PUBLIC_REGION } from '$app/env/public';`)).page).toBe(
			false
		);
	});

	test('`$app/state` anywhere in the closure is a reader', () => {
		const marks = marks_for(script(`\timport { read } from './helper';`), {
			'src/lib/helper.ts': `${dedent`
				import { page } from '$app/state';
				export const read = () => page.data;
			`}\n`
		});
		expect(marks.page).toBe(true);
		expect(resolveFeatures(marks)).toEqual(expect.arrayContaining(['page', 'mpa-nav']));
	});

	test("with the router, the router's handle is the page's navigation handle: no MPA handle ships", () => {
		const marks = { complete: true, hydrate: ['load'], page: true };
		expect(resolveFeatures({ ...marks, router: true })).toEqual(
			expect.arrayContaining(['page', 'router'])
		);
		expect(resolveFeatures({ ...marks, router: true })).not.toContain('mpa-nav');
		expect(resolveFeatures({ ...marks, router: false })).toContain('mpa-nav');
		expect(resolveFeatures({ ...marks, router: true, foreign: true })).not.toContain('mpa-nav');
	});

	test('`$app/navigation` reaches the navigation handle', () => {
		expect(marks_for(script(`\timport { goto } from '$app/navigation';`)).page).toBe(true);
	});

	test('a package the walk cannot follow fails open', () => {
		expect(marks_for(script(`\timport { thing } from 'some-ui-kit';`)).page).toBe(true);
	});

	test('an import the walk cannot resolve fails open', () => {
		expect(marks_for(script(`\timport { thing } from './missing';`)).page).toBe(true);
	});

	test('`$env` and generated modules read no page, and the walk follows them no further', () => {
		const marks = marks_for(
			script(`\timport { PUBLIC_X } from '$env/static/public';
	import gen from 'virtual:thing';
	import ogy from 'ogygia:thing';`)
		);
		expect(marks.page).toBe(false);
	});

	test('a directory import is followed into its index file, so it is not an unresolved one', () => {
		const marks = marks_for(script(`\timport { n } from './helpers';`), {
			'src/lib/helpers/index.ts': `export const n = 1;\n`
		});
		expect(marks.page).toBe(false);
	});

	test('a module the walk does not read (markdown) fails open', () => {
		const marks = marks_for(script(`\timport Doc from './doc.md';`), {
			'src/lib/doc.md': `# hi\n`
		});
		expect(marks.page).toBe(true);
	});

	test('imports the walk cannot read fail open: a computed import(), import.meta.glob (#2685)', () => {
		expect(marks_for(script('\tconst m = import(`./w/${name}.svelte`);')).page).toBe(true);
		expect(marks_for(script("\tconst m = import.meta.glob('./w/*.svelte');")).page).toBe(true);
	});

	test('a waking snippet the page passes is a reader: the walk cannot read its entry (#2685)', () => {
		const marks = marks_for(
			`${dedent`
				<script>
					let { top } = $props();
				</script>
				{@render top?.()}
			`}\n`,
			{
				'src/routes/+page.svelte': `${dedent`
					<script>
						import Island from '$lib/Island.svelte' with { wake: 'load' };
						import Reader from '$lib/Reader.svelte';
					</script>
					<Island>
						{#snippet top()}<Reader />{/snippet}
					</Island>
				`}\n`,
				'src/lib/Reader.svelte': `${dedent`
					<script>
						import { page } from '$app/state';
					</script>
					<p>{page.url}</p>
				`}\n`
			}
		);
		expect(marks.page).toBe(true);
	});

	test('a federated island is a reader the walk never saw', () => {
		const island = script(`\timport { untrack } from 'svelte';`);
		expect(marks_for(island, {}, { foreign_hydrate: true }).page).toBe(true);
	});

	test("a plugin's browser half wakes no island, so it is no reader", () => {
		const island = script(`\timport { untrack } from 'svelte';`);
		const client = { client_plugins: [{ name: '@x/plugin', module: '/x/plugin/client.js' }] };
		expect(marks_for(island, {}, client).page).toBe(false);
		expect(marks_for(island, {}, { ...client, foreign_hydrate: true }).page).toBe(true);
	});
});

describe('head mark', () => {
	const head = (island: string, extra: Record<string, string> = {}, init: object = {}) =>
		marks_for(island, extra, init).head;

	test('an island whose closure renders no <svelte:head> ships no head record', () => {
		const marks = marks_for(script(`\timport { n } from './helper';`), {
			'src/lib/helper.ts': `export const n = 1;\n`
		});
		expect(marks.head).toBe(false);
		expect(resolveFeatures(marks)).not.toContain('head');
	});

	test('<svelte:head> in the island ships it', () => {
		const marks = marks_for(`${script('')}<svelte:head><title>t</title></svelte:head>\n`);
		expect(marks.head).toBe(true);
		expect(resolveFeatures(marks)).toContain('head');
	});

	test('<svelte:head> in a component the island renders ships it', () => {
		expect(
			head(script(`\timport Meta from './Meta.svelte';`), {
				'src/lib/Meta.svelte': `<svelte:head><meta name="x" content="y" /></svelte:head>\n`
			})
		).toBe(true);
	});

	test("a module of Svelte's compiled output (a precompiled component) ships it", () => {
		expect(
			head(script(`\timport Pre from './pre.js';`), {
				'src/lib/pre.js': `${dedent`
					import * as $ from 'svelte/internal/client';
					export default $;
				`}\n`
			})
		).toBe(true);
	});

	test('what the walk cannot follow ships it: a package, an unresolved import, a federated island', () => {
		expect(head(script(`\timport { thing } from 'some-ui-kit';`))).toBe(true);
		expect(head(script(`\timport { thing } from './missing';`))).toBe(true);
		expect(head(script(''), {}, { foreign_hydrate: true })).toBe(true);
	});

	const META = {
		'src/lib/Meta.svelte': `<svelte:head><meta name="x" content="y" /></svelte:head>\n`
	};
	const page_with = (body: string) => ({
		'src/routes/+page.svelte': `${dedent`
			<script>
				import Island from '$lib/Island.svelte' with { wake: 'load' };
				import Meta from '$lib/Meta.svelte';
			</script>
		`}\n${body}\n`
	});
	const rendering = (markup: string, imports = '') =>
		`${dedent`
			<script>
			${imports}
				let { top, children, show = true } = $props();
			</script>
			${markup}
		`}\n`;

	test('a snippet the page passes, which wakes as its own entry, ships it: the walk cannot read that entry, so it fails closed', () => {
		expect(
			head(rendering('{@render top?.()}'), {
				...META,
				...page_with(dedent`
					<Island>
						{#snippet top()}<Meta />{/snippet}
					</Island>
				`)
			})
		).toBe(true);
	});

	test('static children freeze to server HTML, so a head they render never runs in the browser', () => {
		expect(
			head(rendering('{@render children?.()}'), {
				...META,
				...page_with('<Island><Meta /></Island>')
			})
		).toBe(false);
	});

	test.each<[string, string, string, Record<string, string>]>([
		[
			'an {#if} of an imported component',
			'{#if show}<Meta />{/if}',
			"\timport Meta from './Meta.svelte';",
			{}
		],
		[
			'<svelte:component> of an imported component',
			'<svelte:component this={C} />',
			dedent`
					import Meta from './Meta.svelte';
					const C = Meta;
			`,
			{}
		],
		[
			'a snippet imported from another component',
			'{@render shared()}',
			"\timport { shared } from './Snips.svelte';",
			{
				'src/lib/Snips.svelte': `${dedent`
					<script module>
						import Meta from './Meta.svelte';
						export { shared };
					</script>
					{#snippet shared()}<Meta />{/snippet}
				`}\n`
			}
		],
		['a dynamic import()', '{#await import("./Meta.svelte") then M}<M.default />{/await}', '', {}],
		[
			'import.meta.glob, whose modules the walk cannot list (fails closed)',
			'{#each Object.values(mods) as M}<M.default />{/each}',
			"\tconst mods = import.meta.glob('./M*.svelte', { eager: true });",
			{}
		]
	])('%s ships it', (_, markup, imports, extra) => {
		expect(head(rendering(markup, imports), { ...META, ...extra })).toBe(true);
	});

	test('the router keeps it: a navigation keeps what an island wrote in the head, from code too', () => {
		expect(resolveFeatures({ complete: true, hydrate: ['load'], head: false })).not.toContain(
			'head'
		);
		expect(
			resolveFeatures({ complete: true, hydrate: ['load'], head: false, router: true })
		).toContain('head');
	});

	test('marks without the head mark (a build before it) ship it', () => {
		expect(resolveFeatures({ complete: true, hydrate: ['load'] })).toContain('head');
		expect(resolveFeatures({ complete: true, hydrate: ['load'], head: false })).not.toContain(
			'head'
		);
	});
});

// A FEDERATED APP's page carries regions its own build never compiled: a peer's fragment brings its
// islands, its holes, its lakes. The features those need are in the build whatever the app's own
// regions are (#909: a peer's deferred widget, in a shell with no deferred region of its own, never
// loaded in production — the frame store and the element's fetch path were folded out).
describe('foreign regions', () => {
	const island = script(`\timport { untrack } from 'svelte';`);

	test('an app with no deferred region of its own does not ship the frame store', () => {
		const marks = marks_for(island);
		expect(resolveFeatures(marks)).not.toContain('frames');
		expect(frames_bit(generateRuntimeFlagsSource(marks, '/rt'))).toBe(false);
	});

	test("a federated app ships what a peer's regions need, with no region of its own needing it", () => {
		const marks = marks_for(island, {}, { foreign_hydrate: true });
		expect(resolveFeatures(marks)).toEqual(
			expect.arrayContaining(['frames', 'morph', 'lakes', 'interaction'])
		);
		expect(frames_bit(generateRuntimeFlagsSource(marks, '/rt'))).toBe(true);
	});

	// The rule over every combination: whatever regions a peer's build compiled (its marks), a
	// federated app with none of its own ships every feature they need. Not `wire` (the codec loads
	// on use) nor `wire-classes` (this build's own classes, which a peer's props never name).
	test('foreign needs every feature a peer region can need, for every combination of region marks', () => {
		const page_level = { complete: true, page: false, remoteSeeds: false, router: false } as const;
		const not_for_peers: ReadonlySet<string> = new Set(['wire', 'wire-classes']);
		const foreign = new Set(resolveFeatures({ ...page_level, forms: false, foreign: true }));
		const flags = ['persist', 'live', 'morph', 'lakes', 'wire', 'context'] as const;
		const lists = {
			hydrate: [[], ['load'], ['visible'], ['none'], ['interaction']],
			defer: [[], ['load']],
			persistKeys: [[], ['k']]
		};
		let rows = 0;
		for (let bits = 0; bits < 1 << flags.length; bits++)
			for (const hydrate of lists.hydrate)
				for (const defer of lists.defer)
					for (const persistKeys of lists.persistKeys) {
						const marks: RuntimeMarks = {
							...page_level,
							forms: false,
							hydrate,
							defer,
							persistKeys
						};
						flags.forEach((f, i) => (marks[f] = (bits & (1 << i)) !== 0));
						for (const id of resolveFeatures(marks))
							if (!not_for_peers.has(id))
								expect(foreign.has(id), `${id} for ${JSON.stringify(marks)}`).toBe(true);
						rows++;
					}
		expect(rows).toBe(64 * 5 * 2 * 2);
	});
});
