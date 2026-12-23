// What Region renders when the browser creates it (a client navigation, an island re-creating it,
// Kit mounting fresh), for every kind of input: each mode, held values of every kind, a promise,
// holes and lakes in and out of an island, a live snippet. The browser never writes the head, an
// opaque region comes up as an empty element its own source refills, and a live region hands each
// value to its element (`applyLive`). Snapshotted byte for byte, with what reached the console.
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { createRawSnippet, flushSync, mount, setContext, unmount, type Component } from 'svelte';
import RegionUnder from '../_fixtures/RegionUnder.svelte';
import Tiny from '../_fixtures/Tiny.svelte';
import Wrap from '../_fixtures/Wrap.svelte';
import Echo from '../_fixtures/Echo.svelte';
import IslandWithHole from '../_fixtures/IslandWithHole.svelte';
import { REGION_BRAND } from '../../src/region.ts';
import { setNested } from '../../src/nested.ts';
import { setInLake, setInLiveSnippet } from '../../src/context.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import { publish_kit_hydrates } from '../../src/runtime/kit-boot.ts';
import { mark_written } from '../../src/frame.ts';
import { _reset } from '../../src/runtime/frame-store.ts';
import RegionSet from '../_fixtures/RegionSet.svelte';
import { normalize_hashes } from '../_normalize-hashes.ts';
import { region_props } from '../_region-settings.ts';
import * as ProbeFallback from './fixtures/ProbeFallback.svelte';

const { probe_fallback } = ProbeFallback as unknown as { probe_fallback: unknown };

type Props = Record<string, unknown>;
const snippet = (html: string) => createRawSnippet(() => ({ render: () => html }));

const ISLAND = {
	__mode: 'island',
	__entry: '/islands/tiny.js',
	__component: Tiny,
	__props: { n: 1 }
};
const HOLE = { __mode: 'server', __entry: 'hole-a', __component: Tiny, __props: { q: 'x' } };
const LAKE = { __mode: 'lake', __entry: 'lake-a', __props: { l: 1 } };
const brand = (v: Props) => ({ [REGION_BRAND]: true, ...v });
const dual = (extra: Props = {}) =>
	brand({
		kind: 'dual',
		component: Tiny,
		props: { d: 1 },
		id: 'dual-a',
		module: '/islands/dual.js',
		...extra
	});
const deferred = (extra: Props = {}) =>
	brand({
		kind: 'deferred',
		id: 'held-a',
		props: { h: 1 },
		url: '/__ogygia__?id=held-a',
		module: '',
		...extra
	});

const written = (v: Props, order: { v: number; d?: number }) => {
	mark_written(v, order);
	return v;
};

type Place = {
	nested?: boolean;
	live_snippet?: boolean;
	in_lake?: boolean;
	context?: [string, string];
	csr?: boolean;
};
const setup = (place: Place) => (): void => {
	if (place.csr) {
		runtime_session.kit_page = true;
		publish_kit_hydrates();
	}
	if (place.nested) setNested(true, () => 'load');
	if (place.live_snippet) setInLiveSnippet(true);
	if (place.in_lake) setInLake();
	if (place.context) setContext(place.context[0], place.context[1]);
};

const lived: unknown[] = [];
let proto: { applyLive?: unknown } | null = null;
beforeAll(() => {
	if (!customElements.get('ogygia-region'))
		customElements.define('ogygia-region', class extends HTMLElement {});
	proto = customElements.get('ogygia-region')!.prototype as { applyLive?: unknown };
	Object.defineProperty(proto, 'applyLive', {
		configurable: true,
		value(this: Element, v: unknown) {
			lived.push(v);
		}
	});
});
afterAll(() => {
	if (proto) delete proto.applyLive;
});
afterEach(() => {
	document.body.innerHTML = '';
	lived.length = 0;
	_reset();
	runtime_session.kit_page = undefined;
	vi.restoreAllMocks();
});

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

async function out(regions: Props[], place: Place = {}): Promise<string> {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	const target = document.body.appendChild(document.createElement('div'));
	const head_before = document.head.children.length;
	const app = mount(RegionUnder as unknown as Component<Props>, {
		target,
		props: { setup: setup(place), regions: regions.map(region_props) }
	});
	flushSync();
	await settle();
	const said = [...warn.mock.calls, ...error.mock.calls].map((c) => c.map(String).join(' '));
	// @why Chromium writes a style that script set after the other attributes and Firefox before them, so each moves last (test: test/browser/region-client.test.ts › island)
	for (const el of target.querySelectorAll('[style]')) {
		const style = el.getAttribute('style')!;
		el.removeAttribute('style');
		el.setAttribute('style', style);
	}
	const text = JSON.stringify(
		{
			body: target.innerHTML,
			head_tags: [...document.head.children].slice(head_before).map((el) => el.outerHTML),
			apply_live: lived,
			console: said
		},
		null,
		1
	);
	await unmount(app);
	return text;
}

const CASES: Array<[name: string, regions: Props[], place?: Place]> = [
	['island', [ISLAND]],
	['island with children', [{ ...ISLAND, children: snippet('<i>kid</i>') }]],
	['island nested in an island', [{ ...ISLAND, idle: true }], { nested: true }],
	[
		'island nested whose wrapper loads late',
		[{ ...ISLAND, __component: undefined, __load: () => Promise.resolve(Tiny) }],
		{ nested: true }
	],
	[
		'island at the top whose wrapper has no component',
		[{ ...ISLAND, __component: undefined, __load: () => Promise.resolve(Tiny) }]
	],
	[
		'island in a live snippet, with a hole in it',
		[{ __mode: 'island', __entry: '/islands/host.js', __component: IslandWithHole, __props: {} }],
		{ nested: true, live_snippet: true }
	],
	['hole', [{ ...HOLE, ogygiaFallback: snippet('<p>wait</p>') }]],
	['hole nested in an island', [HOLE], { nested: true }],
	[
		'hole in a live snippet, created fresh: its fallback, with the page contexts',
		[{ ...HOLE, ogygiaFallback: snippet('<p>wait</p>') }],
		{ nested: true, live_snippet: true, context: ['page-key', 'page-value'] }
	],
	['hole in a live snippet with no fallback', [HOLE], { nested: true, live_snippet: true }],
	['lake in the shell', [{ ...LAKE, children: snippet('<p>lake</p>') }]],
	['lake in an island', [{ ...LAKE, children: snippet('<p>lake</p>') }], { nested: true }],
	[
		'held inline value',
		[{ of: brand({ kind: 'inline', component: Tiny, props: {} }), children: snippet('<i>kid</i>') }]
	],
	['held static dual', [{ of: dual() }]],
	['held interactive dual', [{ of: dual({ hydrate: 'idle' }) }]],
	['held deferred value', [{ of: deferred(), placeholder: snippet('<p>wait</p>') }]],
	[
		'held deferred value that wakes',
		[{ of: deferred({ module: '/islands/held.js', hydrate: 'load' }) }]
	],
	[
		'held live value',
		[
			{
				of: deferred({ html: '<b>live</b>', hydrate: 'load', module: '/islands/held.js' }),
				placeholder: snippet('<p>wait</p>')
			}
		]
	],
	[
		'held live value with only children',
		[{ of: deferred({ html: '<b>live</b>' }), children: snippet('<p>kid</p>') }]
	],
	['held baked value created fresh', [{ of: deferred({ html: '<b>baked</b>' }), __baked: true }]],
	[
		'held promise',
		[
			{
				of: Promise.resolve(deferred({ html: '<b>late</b>' })),
				placeholder: snippet('<p>wait</p>')
			}
		]
	],
	[
		'held promise that never lands',
		[{ of: new Promise(() => {}), placeholder: snippet('<p>wait</p>') }]
	],
	[
		'lake on a csr=true page, created fresh',
		[{ ...LAKE, children: snippet('<p>lake</p>') }],
		{ csr: true }
	],
	['island on a csr=true page', [ISLAND], { csr: true }],
	['hole on a csr=true page', [{ ...HOLE, ogygiaFallback: snippet('<p>wait</p>') }], { csr: true }],
	[
		'hole on a csr=true page, created fresh: its fallback reads the page contexts',
		[{ ...HOLE, ogygiaFallback: probe_fallback }],
		{ csr: true, context: ['probe', 'page-value'] }
	],
	[
		'hole in a live snippet, created fresh: its fallback reads the page contexts',
		[{ ...HOLE, ogygiaFallback: probe_fallback }],
		{ nested: true, live_snippet: true, context: ['probe', 'page-value'] }
	],
	[
		'held live value written to the frame store',
		[{ of: written(deferred({ html: '<b>live</b>' }), { v: 7, d: 2 }) }]
	]
];

for (const [name, regions, place] of CASES)
	test(name, async () => {
		expect(normalize_hashes(await out(regions, place))).toMatchSnapshot();
	});

/** Mount one region, then hand it each next set of props: the `<ogygia-region>` after each. */
async function elements_over(first: Props, ...next: Props[]): Promise<Array<Element | null>> {
	const target = document.body.appendChild(document.createElement('div'));
	const app = mount(RegionSet as unknown as Component<{ first: Props }>, {
		target,
		props: { first: region_props(first) }
	}) as { set: (r: Props) => void };
	flushSync();
	const seen = [target.querySelector('ogygia-region')];
	for (const r of next) {
		app.set(region_props(r));
		flushSync();
		seen.push(target.querySelector('ogygia-region'));
	}
	await unmount(app);
	return seen;
}

test('a held deferred value with the same id and props keeps its element', async () => {
	const [a, b] = await elements_over({ of: deferred() }, { of: deferred() });
	expect(a).not.toBeNull();
	expect(b).toBe(a);
});

test('a held deferred value with other props is a new element', async () => {
	const [a, b] = await elements_over({ of: deferred() }, { of: deferred({ props: { h: 2 } }) });
	expect(b).not.toBeNull();
	expect(b).not.toBe(a);
	expect(b!.getAttribute('endpoint')).toBe('/__ogygia__?id=held-a');
});

test('a held deferred value with another id is a new element at its own address', async () => {
	const [a, b] = await elements_over(
		{ of: deferred() },
		{ of: deferred({ id: 'held-b', url: '/__ogygia__?id=held-b' }) }
	);
	expect(b).not.toBe(a);
	expect(b!.getAttribute('endpoint')).toBe('/__ogygia__?id=held-b');
});

test('a held deferred value whose props cannot be written keeps its element while its id stays', async () => {
	const [a, b] = await elements_over(
		{ of: deferred({ props: { f: () => 1 } }) },
		{ of: deferred({ props: { f: () => 2 } }) }
	);
	expect(a).not.toBeNull();
	expect(b).toBe(a);
});

test('an island nested whose wrapper loads late renders its children inside it', async () => {
	const text = JSON.parse(
		await out(
			[
				{
					...ISLAND,
					__component: undefined,
					__load: () => Promise.resolve(Wrap),
					children: snippet('<i>kid</i>')
				}
			],
			{ nested: true }
		)
	) as { body: string };
	expect(text.body.replace(/<!--[^]*?-->/g, '')).toBe('<section data-wrap=""><i>kid</i></section>');
});

test('a held deferred value whose props cannot be written is a new element when its id changes', async () => {
	const [a, b] = await elements_over(
		{ of: deferred({ props: { f: () => 1 } }) },
		{ of: deferred({ id: 'held-b', url: '/__ogygia__?id=held-b', props: { f: () => 1 } }) }
	);
	expect(b).not.toBeNull();
	expect(b).not.toBe(a);
	expect(b!.getAttribute('endpoint')).toBe('/__ogygia__?id=held-b');
});

test('a baked live value that turns into a plain held value hands its element nothing more', async () => {
	const [a, b] = await elements_over(
		{ of: deferred({ html: '<b>baked</b>' }), __baked: true },
		{ of: deferred(), __baked: true }
	);
	expect(a).not.toBeNull();
	expect(b).not.toBe(a);
	expect(lived.map((v) => (v as { html: string }).html)).toEqual(['<b>baked</b>']);
});

for (const [where, place] of [
	['in a live snippet', { nested: true, live_snippet: true }],
	['on a csr=true page', { csr: true }]
] as const)
	test(`a hole created fresh ${where} tears its fallback down when it goes`, async () => {
		let up = 0;
		let down = 0;
		const fallback = createRawSnippet(() => ({
			render: () => '<p>wait</p>',
			setup: () => {
				up++;
				return () => down++;
			}
		}));
		const target = document.body.appendChild(document.createElement('div'));
		const app = mount(RegionUnder as unknown as Component<Props>, {
			target,
			props: {
				setup: setup(place),
				regions: [region_props({ ...HOLE, ogygiaFallback: fallback })]
			}
		});
		flushSync();
		expect(target.querySelector('ogygia-region p')?.textContent).toBe('wait');
		expect([up, down]).toEqual([1, 0]);
		await unmount(app);
		flushSync();
		expect([up, down]).toEqual([1, 1]);
	});

test('a lake with no entry, created empty on a csr=true page, warns with no entry named', async () => {
	const text = JSON.parse(await out([{ ...LAKE, __entry: '' }], { csr: true })) as {
		console: string[];
	};
	expect(text.console).toEqual(['[ogygia] https://ogygiajs.dev/e/lake_mounted_without_html']);
});

test('a baked live value that turns into an unbaked live one hands each value to one element only', async () => {
	const [a, b] = await elements_over(
		{ of: deferred({ html: '<b>one</b>' }), __baked: true },
		{ of: deferred({ html: '<b>two</b>' }) },
		{ of: deferred({ html: '<b>three</b>' }) }
	);
	expect(b).not.toBe(a);
	expect(lived.map((v) => (v as { html: string }).html)).toEqual([
		'<b>one</b>',
		'<b>two</b>',
		'<b>three</b>'
	]);
});

test('a baked live value hands each new baked value to the element it adopted, which stays', async () => {
	const [a, b, c] = await elements_over(
		{ of: deferred({ html: '<b>one</b>' }), __baked: true },
		{ of: deferred({ html: '<b>two</b>' }), __baked: true },
		{ of: deferred({ html: '<b>two</b>' }), __baked: true }
	);
	expect(a).not.toBeNull();
	expect(b).toBe(a);
	expect(c).toBe(a);
	expect(lived.map((v) => (v as { html: string }).html)).toEqual([
		'<b>one</b>',
		'<b>two</b>',
		'<b>two</b>'
	]);
});

test('a baked live region hands its element nothing once it is unmounted', async () => {
	const target = document.body.appendChild(document.createElement('div'));
	const app = mount(RegionSet as unknown as Component<{ first: Props }>, {
		target,
		props: { first: region_props({ of: deferred({ html: '<b>one</b>' }), __baked: true }) }
	}) as { set: (r: Props) => void };
	flushSync();
	await unmount(app);
	app.set(region_props({ of: deferred({ html: '<b>two</b>' }), __baked: true }));
	flushSync();
	expect(lived.map((v) => (v as { html: string }).html)).toEqual(['<b>one</b>']);
});

test('a held static dual created in the browser hands its props to its component', async () => {
	const html = await out([{ of: dual({ component: Echo, props: { text: 'from the dual' } }) }]);
	expect(JSON.parse(html).body).toContain('<i data-echo="">from the dual</i>');
});

test('a held live value hands each new value to its element, which stays', async () => {
	const [a, b] = await elements_over(
		{ of: deferred({ html: '<b>one</b>' }) },
		{ of: deferred({ html: '<b>two</b>' }) }
	);
	expect(b).toBe(a);
	expect(lived.map((v) => (v as { html: string }).html)).toEqual(['<b>one</b>', '<b>two</b>']);
});
