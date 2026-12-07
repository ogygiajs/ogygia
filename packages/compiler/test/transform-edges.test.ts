// Edges of the region transform the mutation pass found unpinned: which ids are ogygia's own glue,
// the `.ts` region import's option reader (only the configured names), and what a
// `render: 'live'` region may carry (only what the revalidate endpoint can serialize).
import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { dedent } from '@ogygia/core/contract';
import {
	is_island_path,
	transformHost,
	transformTsRegions,
	wrapperVirtualId
} from '../src/region/transform.ts';
import { HOST_CTX_DEFAULTS } from './_host-ctx.ts';
import { code_fn } from './_code-fn.ts';

type Ctx = Parameters<typeof transformHost>[2];
function ctx(importKeys?: Record<string, string>): Ctx {
	return {
		...HOST_CTX_DEFAULTS,
		importKeys,
		root: '/app',
		libDir: '/app/src/lib',
		readFile: () => null,
		dev: false,
		virtualPathFor: (_host: string, iid: string) => `ogygia:region/entry/${iid}.js`,
		wrapperPathFor: (_host: string, iid: string) => wrapperVirtualId(iid),
		devUrlFor: (p: string) => `/@id/${p}`,
		visibleMargin: '0px',
		presets: {},
		pathModule: path
	} as Ctx;
}

describe('is_island_path: ogygia glue ids, by family and extension', () => {
	it.each([
		['ogygia:region/entry/a.js', true],
		['ogygia:region/entry/a.svelte', true],
		['ogygia:region/entry/a.js?v=1', true],
		['ogygia:region/entry/a.ts', false],
		['ogygia:region/wrapper/a.svelte', true],
		['ogygia:region/wrapper/a.js', false],
		['ogygia:region/binding/a.js', true],
		['ogygia:region/binding/a.svelte', false],
		['ogygia:region/lazy/a.js', true],
		['ogygia:region/lazy/a.svelte', false],
		['/app/.ogygia/a.svelte', true],
		['/app/.ogygia/a.js', false],
		['/app/src/entry/a.js', false],
		['/app/src/A.svelte', false]
	])('%s → %s', (id, want) => {
		expect(is_island_path(id)).toBe(want);
	});
});

describe('a marked named import in a .ts module: the option reader', () => {
	const compile = (opts: string, keys?: Record<string, string>) => {
		const src = dedent`
			import { H as X } from '$lib/H.svelte' with ${opts};
			export { X };
		`;
		try {
			const out = transformTsRegions(src, '/app/src/lib/r.ts', ctx(keys));
			return String(out!.islands[0].identity).split('\u0000')[1];
		} catch (e) {
			return `refused: ${(e as Error).message.split('\n')[0]}`;
		}
	};

	it.each([
		[`{ wake: 'load' }`, undefined, 'region:load'],
		[`{ 'wake': 'load' }`, undefined, 'region:load'],
		[`{ region: 'raw' }`, undefined, 'region:raw'],
		[`{ render: 'deferred', fetch: 'idle' }`, undefined, 'defer:idle'],
		// a configured name is read (asRegion also read the default name beside it; an import
		// attribute reads the configured one, as a `.svelte` host's import does)
		[`{ hydrate: 'load' }`, { wake: 'hydrate' }, 'region:load'],
		[`{ held: 'raw' }`, { region: 'held' }, 'region:raw'],
		[`{ show: 'deferred', when: 'idle' }`, { render: 'show', fetch: 'when' }, 'defer:idle']
	])('%s with keys %j → %s', (opts, keys, want) => {
		expect(compile(opts, keys)).toBe(want);
	});

	it.each([[`{ color: 'red' }`], [`{ render: 'deferred', region: 'raw' }`]])(
		'%s is refused',
		(opts) => {
			expect(compile(opts)).toMatch(/^refused: /);
		}
	);

	it.each([
		[`{ wake: 'load' }`, { wake: 'hydrate' }],
		[`{ region: 'raw' }`, { region: 'held' }],
		[`{ render: 'deferred', fetch: 'idle' }`, { render: 'show', fetch: 'when' }]
	])(
		'with a renamed key, %s under the default name stays a plain import (keys %j)',
		(opts, keys) => {
			const src = dedent`
			import { H as X } from '$lib/H.svelte' with ${opts};
			export { X };
		`;
			expect(transformTsRegions(src, '/app/src/lib/r.ts', ctx(keys))).toBeNull();
		}
	);
});

describe("render: 'live' carries only what the revalidate endpoint can serialize", () => {
	const place = (tag: string) => {
		const src = dedent`
			<script>
			import L from './L.svelte' with { render: 'live' };
			let { ...rest } = $props();
			let v = $state(1);
			</script>
			${tag}
		`;
		try {
			transformHost(src, '/app/src/routes/+page.svelte', ctx());
			return 'ok';
		} catch (e) {
			return (e as Error).message.split('\n')[0];
		}
	};

	it.each([
		'<L />',
		'<L title="x" n={1} />',
		'<L {...rest} />',
		'<L online={true} hidden />',
		'<L label="a {v} b" />',
		'<L>\n\t\n</L>'
	])('%s is allowed', (tag) => {
		expect(place(tag)).toBe('ok');
	});

	it.each([
		['<L>x</L>', /cannot have children/],
		['<L bind:value={v} />', /cannot use `bind:value`/],
		['<L onclick={() => v++} />', /cannot use `onclick`/],
		['<L onpointerdown={rest.f} />', /cannot use `onpointerdown`/],
		['<L render={() => v} />', /cannot use a function value for `render`/],
		['<L render={function () { return v; }} />', /cannot use a function value for `render`/],
		['<L {@attach rest.a} />', /cannot use `AttachTag`/]
	])('%s is refused', (tag, re) => {
		expect(place(tag)).toMatch(re);
	});

	it.each([
		[`{ render: 'live', revalidate: 'visible' }`, 'lake:swr:when:visible:margin:50px'],
		[
			`{ render: 'live', revalidate: 'visible', margin: '9px' }`,
			'lake:swr:when:visible:margin:9px'
		],
		[`{ render: 'live', revalidate: 'idle', margin: '9px' }`, 'lake:swr:when:idle']
	])('a live preset %s revalidating on visible takes a margin: %s', (preset, want) => {
		const src = dedent`
			<script>
			import L from './L.svelte' with { preset: 'p' };
			</script>
			<L />
		`;
		const c = {
			...ctx(),
			visibleMargin: '50px',
			presets: { p: code_fn(`return ${preset}`)() }
		} as Ctx;
		const out = transformHost(src, '/app/src/routes/+page.svelte', c)!;
		expect(String(out.islands[0].identity).split('\u0000')[1]).toBe(want);
	});
});

describe('region_dotted_tag: the hint names the import keys the compiler accepts', () => {
	const hint = (keys: Record<string, string> | undefined, wake: string) => {
		const src = dedent`
			<script>
			import C from './C.svelte' with { ${wake}: 'load' };
			</script>
			<C.Item />
		`;
		try {
			transformHost(src, '/app/src/routes/+page.svelte', ctx(keys));
			return 'ok';
		} catch (e) {
			return (e as Error).message;
		}
	};

	it.each([
		[undefined, 'wake', 'render'],
		[{ wake: 'when', render: 'how' }, 'when', 'how']
	])('importKeys %j → the hint names %s and %s', (keys, wake, render) => {
		const message = hint(keys, wake);
		expect(message).toContain('region_dotted_tag');
		expect(message).toContain(`with { ${wake}: '…' }`);
		expect(message).toContain(`with { ${render}: '…' }`);
		expect(message).not.toMatch(/hydrate|defer/);
	});
});

describe('call-site shapes: dotted tags and a hole’s children', () => {
	const compile = (imports: string, markup: string) => {
		const src = dedent`
			<script>
			${imports}
			</script>
			${markup}
		`;
		try {
			transformHost(src, '/app/src/routes/+page.svelte', ctx());
			return 'ok';
		} catch (e) {
			return (e as { code?: string }).code ?? String(e);
		}
	};
	const ISLAND = `import C from './C.svelte' with { wake: 'load' };`;
	const LAKE = `import C from './C.svelte' with { wake: 'none' };`;
	const HOLE = `import C from './C.svelte' with { render: 'deferred' };`;
	const UI = `import * as UI from './ui.ts';`;

	it.each([
		[`${ISLAND}\n${UI}`, '<C /><UI.Button />', 'ok'],
		[LAKE, '<C><C.Item /></C>', 'ok'],
		[ISLAND, '<C.Item />', 'region_dotted_tag'],
		[HOLE, '<C>{#snippet ogygiaFallback()}<p>…</p>{/snippet}</C>', 'ok'],
		[
			HOLE,
			dedent`
				<C>
					{#snippet ogygiaFallback()}<p>…</p>{/snippet}
				</C>
			`,
			'ok'
		],
		[HOLE, '<C>{#snippet other()}<p>…</p>{/snippet}</C>', 'region_children_not_portable'],
		[HOLE, '<C><p>x</p></C>', 'region_children_not_portable'],
		[
			HOLE,
			'<C>{#snippet ogygiaFallback()}<p>…</p>{/snippet}<p>x</p></C>',
			'region_children_not_portable'
		]
	])('%s with %s → %s', (imports, markup, want) => {
		expect(compile(imports, markup)).toBe(want);
	});
});

describe('a function written straight into an island prop on a csr=false route is a build error', () => {
	const compile = (
		script: string,
		markup: string,
		routeCsr: boolean | 'unknown' = false,
		id = '/app/src/routes/+page.svelte'
	) => {
		const src = dedent`
			<script>
			import C from './C.svelte' with { wake: 'load' };
			import L from './L.svelte' with { wake: 'none' };
			${script}
			</script>
			${markup}
		`;
		try {
			transformHost(src, id, {
				...ctx(),
				routeCsr: routeCsr === 'unknown' ? undefined : routeCsr
			});
			return 'ok';
		} catch (e) {
			return (e as { code?: string }).code ?? String(e);
		}
	};

	it.each([
		['let n = 0;', '<C onSave={() => (n += 1)} />', 'region_function_prop'],
		['', '<C onSave={function () {}} />', 'region_function_prop'],
		['function save(v) {}', '<C onSave={save} />', 'region_function_prop'],
		['const onSave = (v) => v;', '<C {onSave} />', 'region_function_prop'],
		['const save = (v) => v;', '<div><C onSave={save} /></div>', 'region_function_prop'],
		['', '{#snippet s()}<i>x</i>{/snippet}<C s={s} />', 'ok'],
		['let { header } = $props();', '<C {header} />', 'ok'],
		['const n = 1;', '<C count={n} label="x" />', 'ok'],
		['', '<L onSave={() => 1} />', 'ok'],
		['function save() {} let items = [];', '{#each items as save}<C onSave={save} />{/each}', 'ok'],
		['function save() {}', '{#snippet row(save)}<C onSave={save} />{/snippet}', 'ok'],
		['function save() {}', '{#if true}{@const save = 1}<C onSave={save} />{/if}', 'ok'],
		['function save() {}', '<L let:save><C onSave={save} /></L>', 'ok'],
		['function save() {}', '{#if true}<C onSave={save} />{/if}', 'region_function_prop'],
		['', '{#if true}{@const f = () => 1}<C onSave={f} />{/if}', 'region_function_prop'],
		['function f() {}', '{#if true}{@const f = 1}<C onSave={f} />{/if}', 'ok'],
		['', '<C>{#snippet row()}<C onSave={() => alert(1)} />{/snippet}</C>', 'ok'],
		['', '<C>{#snippet row(x)}{#if x}<C onSave={() => x}/>{/if}{/snippet}</C>', 'ok'],
		['', '<Card>{#snippet row()}<C onSave={() => 1} />{/snippet}</Card>', 'region_function_prop'],
		[
			'let n = 0;',
			'<C>{#snippet row()}<C onSave={() => (n += 1)} />{/snippet}</C>',
			'region_function_prop'
		]
	])('%s %s → %s', (script, markup, want) => {
		expect(compile(script, markup)).toBe(want);
	});

	it('a callback in an island-child snippet that stays in place (it changes page state) is refused', () => {
		expect(
			compile('let n = 0;', '<C>{#snippet row()}<C onSave={() => (n += 1)} />{/snippet}</C>')
		).toBe('region_function_prop');
	});

	it.each([
		['<svelte:fragment slot="row" let:save>', '</svelte:fragment>'],
		['<div slot="row" let:save>', '</div>']
	])(
		'a let: on %s rebinds the name, so the script function is not the one passed',
		(open, close) => {
			expect(compile('function save() {}', `<L>${open}<C onSave={save} />${close}</L>`)).toBe('ok');
		}
	);

	it.each([
		['a shared component or mixed layout (csr unknown)', 'unknown' as const],
		['a csr=true route', true]
	])('on %s a callback prop builds: the island may be inline there, where it works', (_, csr) => {
		expect(compile('let n = 0;', '<C onSave={() => (n += 1)} />', csr)).toBe('ok');
	});

	it("an island used inside another island's own file builds with a callback prop", () => {
		expect(
			compile('let n = 0;', '<C onSave={() => (n += 1)} />', 'unknown', '/app/src/lib/Outer.svelte')
		).toBe('ok');
	});

	it('names the host with its line and column, the island and the prop', () => {
		try {
			transformHost(
				dedent`
					<script>
					import Editor from './Editor.svelte' with { wake: 'load' };
					</script>
					<p>x</p>
					<Editor onSave={() => 1} />
				`,
				'/app/src/routes/+page.svelte',
				{ ...ctx(), routeCsr: false }
			);
			expect.unreachable();
		} catch (e) {
			const msg = (e as Error).message;
			expect(msg).toMatch(/src\/routes\/\+page\.svelte:5:9/);
			expect(msg).toMatch(/<Editor>/);
			expect(msg).toMatch(/`onSave`/);
		}
	});
});

describe('inline stitch on a hole', () => {
	it.each([
		['serve', 'defer:load:stitch:serve'],
		['edge', 'defer:load:stitch:edge']
	])("stitch: '%s' → %s", (mode, want) => {
		const src = dedent`
			<script>
			import D from './D.svelte' with { render: 'deferred', stitch: '${mode}' };
			</script>
			<D />
		`;
		const out = transformHost(src, '/app/src/routes/+page.svelte', ctx())!;
		expect(String(out.islands[0].identity).split('\u0000')[1]).toBe(want);
	});
});

describe('a portable snippet that captures a host store', () => {
	const compile = (decl: string, use: string) => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const src = dedent`
				<script>
				import Widget from './Widget.svelte' with { wake: 'load' };
				import { writable, derived } from 'svelte/store';
				${decl}
				</script>

				<Widget>
					{#snippet children()}
						${use}
					{/snippet}
				</Widget>
			`;
			transformHost(src, `/app/src/routes/s${Math.random()}/+page.svelte`, {
				...ctx(),
				ssr: true
			} as Ctx);
			return warn.mock.calls.flat().join('\n');
		} finally {
			warn.mockRestore();
		}
	};

	it.each([
		['const s = writable(0);', '<b>{s}</b>'],
		['const s = derived(other, (x) => x);', '<b>{s}</b>'],
		['const s = make();', '<b>{s}{$s}</b>'],
		['const s = toStore(() => 1);', '<b>{s}</b>'],
		['const s = fromStore(other);', '<b>{s}</b>']
	])('`%s` used as %s warns that the object cannot cross', (decl, use) => {
		expect(compile(decl, use)).toMatch(/captures the store\s+`s` as an OBJECT/);
	});

	it.each([
		['const s = make();', '<b>{s}</b>'],
		['let s = $state(0);', '<b>{s}</b>'],
		['const slots = {}; const all = $$slots;', '<b>{slots.a}</b>'],
		['const [s] = [writable(0)];', '<b>{s}</b>'],
		['const state = make(); let n = $state(0);', '<b>{state}</b>']
	])('`%s` used as %s does not', (decl, use) => {
		expect(compile(decl, use)).not.toMatch(/as an OBJECT/);
	});

	it('warns once per host, though the server and the client leg both transform it', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const src = dedent`
				<script>
				import Widget from './Widget.svelte' with { wake: 'load' };
				import { writable } from 'svelte/store';
				const s = writable(0);
				</script>

				<Widget>
					{#snippet children()}
						<b>{s}</b>
					{/snippet}
				</Widget>
			`;
			const id = `/app/src/routes/once${Math.random()}/+page.svelte`;
			transformHost(src, id, { ...ctx(), ssr: true } as Ctx);
			transformHost(src, id, { ...ctx(), ssr: false } as Ctx);
			const said =
				warn.mock.calls
					.flat()
					.join('\n')
					.match(/as an OBJECT/g) ?? [];
			expect(said).toHaveLength(1);
		} finally {
			warn.mockRestore();
		}
	});

	it('the frozen-snapshot warning points at the line and column of each $store read', () => {
		const said = compile('const s = writable(0);', '<b>{$s}</b>');
		expect(said).toMatch(/FROZEN/);
		// line 9 is `\t\t<b>{$s}</b>`: the read starts at column 7
		expect(said).toMatch(/\+page\.svelte:9:7\b/);
	});
});

describe("wake: 'false': the error sends the user nowhere they cannot go", () => {
	it('names the fix and no note of this repository', () => {
		const src = dedent`
			<script>
			import C from './C.svelte' with { wake: 'false' };
			</script>
			<C />
		`;
		let message = '';
		try {
			transformHost(src, '/app/src/routes/+page.svelte', ctx());
		} catch (e) {
			message = (e as Error).message;
		}
		expect(message).toContain("wake: 'none'");
		expect(message).not.toMatch(/\b[A-Z]+\.md\b/);
	});
});
