// Browser-project globalSetup (runs in NODE, once): server-render the fixture islands exactly as a
// page would carry them — the component's SSR HTML inside an `<ogygia-region>` shell plus the
// devalue props sidecar — and hand the strings to the browser tests through `provide()`. The tests
// drop that HTML into the document and boot the real runtime, so what hydrates is the real island
// contract (attributes, sidecar, adoption), not a mounted component.
//
// Provided values ride into the browser inside an inline `<script>` of Vitest's orchestrator page.
// A literal `</script>` in the HTML (the props sidecar!) would close that script early and leave
// `window.__vitest_browser_runner__` unset — the "Failed to connect to the browser session" trap.
// So every HTML string is provided base64-encoded; `inject_html()` in the test decodes it.
import type { TestProject } from 'vitest/node';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { stringify } from 'devalue';
import { TEST_MARK_ATTR } from './_response-mark.ts';
import Counter from './fixtures/Counter.svelte';
import MountsEmpty from './fixtures/MountsEmpty.svelte';
import MountsSpan from './fixtures/MountsSpan.svelte';
import LakeKitEmptyHost from './fixtures/LakeKitEmptyHost.svelte';
import ThrowsOnClick from './fixtures/ThrowsOnClick.svelte';
import ThrowsOnMount from './fixtures/ThrowsOnMount.svelte';
import Heavy from './fixtures/Heavy.svelte';
import Label from './fixtures/Label.svelte';
import RigProbe from './fixtures/RigProbe.svelte';
import DeadClick from './fixtures/DeadClick.svelte';
import ChangesThenThrows from './fixtures/ChangesThenThrows.svelte';
import FieldsThenThrows from './fixtures/FieldsThenThrows.svelte';
import BlockThenRead from './fixtures/BlockThenRead.svelte';
import ReadThenBlock from './fixtures/ReadThenBlock.svelte';
import LakeThenReadPage from './fixtures/LakeThenReadPage.svelte';
import HoverThenRead from './fixtures/HoverThenRead.svelte';
import KeptThenRead from './fixtures/KeptThenRead.svelte';
import FileThenRead from './fixtures/FileThenRead.svelte';
import StateThenRead from './fixtures/StateThenRead.svelte';
import FieldsThenRead from './fixtures/FieldsThenRead.svelte';
import RowsThenRead from './fixtures/RowsThenRead.svelte';
import EachNamesThenRead from './fixtures/EachNamesThenRead.svelte';
import EachWholesThenRead from './fixtures/EachWholesThenRead.svelte';
import HtmlThenReadServer from './fixtures/HtmlThenReadServer.svelte';
import HeadStyle from './fixtures/HeadStyle.svelte';
import NestedProbe from './fixtures/NestedProbe.svelte';
import LakeKitHost from './fixtures/LakeKitHost.svelte';
import HoleKitHost from './fixtures/HoleKitHost.svelte';
import LakePageReaderHost from './fixtures/LakePageReaderHost.svelte';
import HeldHoleCard from './fixtures/HeldHoleCard.svelte';
import NestPage from './fixtures/NestPage.svelte';
import LakeIslandPage from './fixtures/LakeIslandPage.svelte';
import LakeThrowsPage from './fixtures/LakeThrowsPage.svelte';
import { render_region_html } from '../../src/server/render-region-html.ts';
import { region } from '../../src/region.ts';
import { set_page, reset_page } from '../../src/shims/page-store.svelte.ts';
import { set_request_event_stub } from '../_stubs/server.request-event.ts';
import { csr_true_routes } from '../_stubs/server.route-csr.ts';
import WokenHoleCard from './fixtures/WokenHoleCard.svelte';
import { hole_answer_context } from '../../src/server/answer-context.ts';
import RegionUnder from '../_fixtures/RegionUnder.svelte';
import { HYDRATE_CASES, place_setup } from './fixtures/hydrate-cases.ts';
import { set_island_css } from '../_stubs/server.region-deps.ts';
import HtmlBesideServer from './fixtures/HtmlBesideServer.svelte';

const COUNTER = '/test/browser/fixtures/Counter.svelte';
const THROWS_ON_CLICK = '/test/browser/fixtures/ThrowsOnClick.svelte';
const MOUNTS_EMPTY = '/test/browser/fixtures/MountsEmpty.svelte';
const MOUNTS_SPAN = '/test/browser/fixtures/MountsSpan.svelte';
const HEAVY = '/test/browser/fixtures/Heavy.svelte';
const HELD_HOLE_CARD = '/test/browser/fixtures/HeldHoleCard.svelte';
const HEAD_STYLE = '/test/browser/fixtures/HeadStyle.svelte';
const HTML_BESIDE = '/test/browser/fixtures/HtmlBeside.svelte';

/** The island shell a page carries: the runtime reads `wake` + `entry`, then the props sidecar. */
function island(entry: string, body: string, props: Record<string, unknown>, wake = 'load') {
	return `<ogygia-region wake="${wake}" entry="${entry}">${body}</ogygia-region><script type="application/ogygia-props" data-ogygia-props>${stringify(props)}\x3C/script>`;
}

const b64 = (s: string) => Buffer.from(s, 'utf-8').toString('base64');

// A real region's SSR content is the component in ONE anchor pair (Region.svelte's dynamic
// component: `<!--[-->` + html + `<!--]-->`), which the runtime hydrates as the component itself.
// `render()` gives exactly that pair, so its body stands in for a placed island's content.

/** A keyed sidecar as the server emits it: `id="og-props-<fp>"` (the id-map lookup) AND the
 *  `data-ogygia-props="<fp>"` attribute (the reconciler's key); `legacy` drops the id — a document
 *  from before the id was stamped, which the runtime still finds by attribute. */
function keyed_sidecar(fp: string, text: string, opts: { legacy?: boolean; json?: boolean } = {}) {
	const id = opts.legacy ? '' : ` id="og-props-${fp}"`;
	const format = opts.json ? ' data-og-format="json"' : '';
	return `<script type="application/ogygia-props"${id} data-ogygia-props="${fp}"${format}>${text}</script>`;
}

/** The page-pass shape: the region carries `data-og-fp`, its KEYED sidecar sits at the END of the
 *  body (after unrelated content), not next to the region — how the handle emits island props. */
function island_tail(
	entry: string,
	body: string,
	props: Record<string, unknown>,
	fp: string,
	legacy = false
) {
	return `<ogygia-region wake="load" entry="${entry}" data-og-fp="${fp}">${body}</ogygia-region><p data-filler>content between the island and its props</p>${keyed_sidecar(fp, stringify(props), { legacy })}`;
}

/** The seed script as the handle emits it (devalue), or on the JSON lane (`data-og-format="json"`). */
function seed_script(seed: Record<string, unknown>, json = false) {
	const text = json ? JSON.stringify(seed) : stringify(seed);
	return `<script type="application/ogygia-page" data-ogygia-page${json ? ' data-og-format="json"' : ''}${TEST_MARK_ATTR}>${text}</script>`;
}

/** SEED REFERENCES: the region's props sidecar is ONE reference into the page seed (the whole
 *  props object is a seed node), and the seed script sits at the end of the body — the page-pass
 *  shape once an island's props come from `page.data`. */
function island_seed_ref(
	entry: string,
	body: string,
	seed_data: Record<string, unknown>,
	path: string[],
	fp: string
) {
	// The props root itself is the seed node: devalue writes it as `["OgygiaSeedRef", <path>]` —
	// produced by the real encoder (a hand-written form is easy to get wrong: devalue arrays hold
	// INDICES, so a literal string inside one reads as a type tag).
	const root = {};
	const props_text = stringify(root, {
		OgygiaSeedRef: (v: unknown) => (v === root ? path : undefined)
	});
	return `<ogygia-region wake="load" entry="${entry}" data-og-fp="${fp}">${body}</ogygia-region><p data-filler>content</p>${keyed_sidecar(fp, props_text)}${seed_script(
		{
			url: 'http://localhost/',
			params: {},
			route: { id: '/' },
			status: 200,
			data: seed_data
		}
	)}`;
}

/** A whole navigable document (for `DOMParser` on the test side): a seed-ref island whose seed
 *  carries `counter.start = start`, under its own fingerprint — page A and page B of a nav. */
function seed_nav_document(body: string, start: number, fp: string) {
	return `<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>page ${start}</title><script type="application/x-runtime-stand-in" data-ogygia-runtime${TEST_MARK_ATTR}>\x3C/script></head><body><h1 data-page-title>page ${start}</h1>${island_seed_ref(COUNTER, body, { counter: { start } }, ['counter'], fp)}</body></html>`;
}

declare module 'vitest' {
	export interface ProvidedContext {
		/** Counter whose props sidecar is a seed REFERENCE (`["OgygiaSeedRef", ["counter"]]`) and
		 *  whose page seed carries `data.counter = { start: 3, … }` — base64. */
		counter_seedref_ssr_b64: string;
		/** A `wake: 'load'` Counter island, SSR'd with `start: 3` — base64 of the HTML. */
		counter_ssr_b64: string;
		/** A `wake: 'load'` island whose render throws once its button was clicked — base64. */
		throws_on_click_ssr_b64: string;
		/** `wake: 'load'` islands that render no element and one `<span hidden>`, each counting its
		 *  mounts on `window.__og_mounts` — base64. */
		mounts_empty_ssr_b64: string;
		mounts_span_ssr_b64: string;
		/** `render(Counter, { start: 5 })` and `render(Label, { text: 'one' })` bodies as they are
		 *  (a deferred answer's and a live region's shape) — base64. */
		counter_render_b64: string;
		label_render_b64: string;
		/** `render(RigProbe)`, the formal rigs' island (fixtures/rig-entry.ts) — base64. */
		rig_render_b64: string;
		/** `render(DeadClick)`: a button with a click handler, then a child that throws as it
		 *  hydrates — base64. */
		dead_click_render_b64: string;
		/** `render(ChangesThenThrows)`: a text and an attribute the client hydrate changes, then a
		 *  child that throws as it hydrates — base64. */
		changes_then_throws_render_b64: string;
		/** `render(FieldsThenThrows)`: fields whose value, tick and chosen option the client hydrate
		 *  sets as properties, then a child that throws as it hydrates — base64. */
		fields_then_throws_render_b64: string;
		/** `render(BlockThenRead)`: a finished `{#if}` block, then a read of a value — base64. */
		block_then_read_render_b64: string;
		/** `render(ReadThenBlock)`: a read of a value, then a finished `{#if}` block — base64. */
		read_then_block_render_b64: string;
		/** LakeThenReadPage: an island whose render has a lake in a finished `{#if}` block, then a read
		 *  of a value — base64. */
		lake_then_read_render_b64: string;
		/** `render(HoverThenRead)`: a child component's element with a `mouseenter` handler, then a read — base64. */
		hover_then_read_render_b64: string;
		/** `render(KeptThenRead)`: a kept widget's element, a field, a deferred hole, then a read — base64. */
		kept_then_read_render_b64: string;
		/** `render(FileThenRead)`: a file field and a checkbox, then a read — base64. */
		file_then_read_render_b64: string;
		/** `render(StateThenRead)`: a field, a details, a checkbox, a scroll pane and a dialog, then a read — base64. */
		state_then_read_render_b64: string;
		/** `render(FieldsThenRead)`: look-alike fields, radios, options, a password and an editable note, then a read — base64. */
		fields_then_read_render_b64: string;
		/** `render(RowsThenRead)`: look-alike rows, checkboxes, textareas, value-less options and file fields, then a read — base64. */
		rows_then_read_render_b64: string;
		/** `render(EachNamesThenRead, { nm: ['a', 'b'] })`: two fields named by an each block, then a read — base64. */
		each_names_then_read_render_b64: string;
		/** `render(EachWholesThenRead, { nm: ['a', 'b'] })`: details and editable blocks given ids by an each block, then a read — base64. */
		each_wholes_then_read_render_b64: string;
		/** `render(HtmlThenReadServer)`: an {@html} range, a kept widget and a field, then a read, as the compiler stamps it — base64. */
		html_then_read_render_b64: string;
		/** `render(ThrowsOnMount, { text: 'one' })`: a live region whose first effect throws — base64. */
		throws_on_mount_render_b64: string;
		/** Two `HeadStyle` islands (`a`, then `b`): their `<svelte:head>` blocks as the page head
		 *  holds them, and their regions with props. */
		head_style_head_b64: string;
		head_style_body_b64: string;
		/** `render(NestedProbe)`: records `isNested()` as it hydrates — base64. */
		probe_render_b64: string;
		/** The same Counter with its props sidecar KEYED (id + attribute) at the end of the body. */
		counter_tail_ssr_b64: string;
		/** The keyed shape from before the server stamped the id: attribute only. */
		counter_tail_legacy_ssr_b64: string;
		/** JSON LANE: a seed-ref Counter whose sidecar and seed are both `data-og-format="json"`. */
		counter_json_lane_ssr_b64: string;
		/** LakeKitHost SSR'd on a csr=true document (a lake wrapping a Counter island) — base64. */
		lake_kit_ssr_b64: string;
		/** LakeKitEmptyHost SSR'd on a csr=true document: a lake with an island that renders no element — base64. */
		lake_kit_empty_ssr_b64: string;
		/** HoleKitHost SSR'd on a csr=true document (a deferred hole with its fallback) — base64. */
		hole_kit_ssr_b64: string;
		/** LakePageReaderHost SSR'd on a csr=true document with `page.data.searchBarMarkup` set: a lake
		 *  wrapping a `wake:'idle'` island whose markup branches on `page.data` — base64. */
		lake_page_reader_ssr_b64: string;
		/** HeldHoleCard baked as a held region that wakes (`render_region_html`, a remote's answer):
		 *  its server island inside — base64. */
		held_hole_card_b64: string;
		/** HYDRATION SCHEDULE: 21 expensive `wake:'load'` islands, 18 below the fold FIRST in document
		 *  order, then 3 in the viewport — base64. */
		heavy_schedule_ssr_b64: string;
		/** Two whole documents of a navigation: seed-ref Counter, `start` 3 then 7 — base64 each. */
		seed_nav_a_html_b64: string;
		seed_nav_b_html_b64: string;
		/** WokenHoleCard as the endpoint answers its hole (it wakes: inside an island) — base64. */
		woken_hole_answer_b64: string;
		/** NestPage: an interaction island (NestHost) with a Counter island nested in it, beside an
		 *  `{@html}` — base64. */
		nest_page_ssr_b64: string;
		/** LakeIslandPage: an interaction island (LakeIslandHost) holding a lake with a custom
		 *  element in it — base64. */
		lake_island_page_ssr_b64: string;
		/** LakeThrowsPage: an interaction island (LakeThrowsHost) holding a lake and a shadow host,
		 *  whose last child throws as it hydrates — base64. */
		lake_throws_page_ssr_b64: string;
		/** Each of `HYDRATE_CASES` rendered in its own request: `{ [name]: { head, body } }` as JSON —
		 *  base64. */
		region_hydrate_cases_b64: string;
		/** HtmlBeside as an interaction island, its server leg stamped by the compiler — base64. */
		html_beside_ssr_b64: string;
	}
}

/** Each hydrate case rendered as its own request renders it: a csr=true route where it says so. */
function render_hydrate_cases(): Record<string, { head: string; body: string }> {
	const out: Record<string, { head: string; body: string }> = {};
	set_island_css({
		'/islands/tiny.js': ['/islands/tiny.css'],
		'/islands/dual.js': ['/islands/dual.css']
	});
	try {
		for (const [name, regions, place] of HYDRATE_CASES) {
			const route = place.csr ? '/kit' : '/plain';
			const event = { route: { id: route }, request: new Request(`https://app.test${route}`) };
			set_request_event_stub(() => event);
			if (place.csr) csr_true_routes.add(route);
			try {
				const r = render(RegionUnder as unknown as Component<Record<string, unknown>>, {
					props: { setup: place_setup(place), regions: regions() }
				});
				out[name] = { head: r.head, body: r.body };
			} finally {
				csr_true_routes.delete(route);
				set_request_event_stub(null);
			}
		}
	} finally {
		set_island_css({});
	}
	return out;
}

/** SSR `comp` inside a request for a csr=true route, so Region takes its Kit-hydrated paths.
 *  `render()`'s body is a LAZY getter (the component runs on first read) — read it in here. */
function render_on_kit_page(comp: Component): string {
	set_request_event_stub(() => ({ route: { id: '/kit' } }));
	csr_true_routes.add('/kit');
	try {
		return render(comp).body;
	} finally {
		csr_true_routes.delete('/kit');
		set_request_event_stub(null);
	}
}

export default async function setup(project: TestProject) {
	// a remote's `await region(Card)`: the binding as the compiler emits it (emit.ts), its schedule a wake
	const card = HeldHoleCard as unknown as Component<Record<string, unknown>>;
	const held_card = {
		__ogRegion: 'held-hole-card',
		__module: HELD_HOLE_CARD,
		__hydrate: 'load',
		__component: card,
		__sign: () => '',
		__renderHtml: (props: Record<string, unknown>, wakes?: boolean) =>
			render_region_html(card, HELD_HOLE_CARD, props, wakes)
	};
	const baked = (await region(held_card as never, {} as never)) as { html?: string };
	project.provide('held_hole_card_b64', b64(baked.html ?? ''));
	const props = { start: 3 };
	const { body } = render(Counter, { props });
	// Root-relative: the browser project's Vite server serves the package root, and the svelte plugin
	// compiles the `.svelte` on import — a real `import(entry)` through `island_module_url`.
	project.provide('counter_ssr_b64', b64(island(COUNTER, body, props)));
	project.provide('mounts_empty_ssr_b64', b64(island(MOUNTS_EMPTY, render(MountsEmpty).body, {})));
	project.provide('mounts_span_ssr_b64', b64(island(MOUNTS_SPAN, render(MountsSpan).body, {})));
	project.provide(
		'throws_on_click_ssr_b64',
		b64(island(THROWS_ON_CLICK, render(ThrowsOnClick).body, {}))
	);
	project.provide('counter_render_b64', b64(render(Counter, { props: { start: 5 } }).body));
	project.provide('label_render_b64', b64(render(Label, { props: { text: 'one' } }).body));
	project.provide('rig_render_b64', b64(render(RigProbe).body));
	project.provide('dead_click_render_b64', b64(render(DeadClick).body));
	project.provide('changes_then_throws_render_b64', b64(render(ChangesThenThrows).body));
	project.provide('fields_then_throws_render_b64', b64(render(FieldsThenThrows).body));
	project.provide(
		'block_then_read_render_b64',
		b64(render(BlockThenRead, { props: { read: () => '3' } }).body)
	);
	project.provide(
		'read_then_block_render_b64',
		b64(render(ReadThenBlock, { props: { read: () => '3' } }).body)
	);
	project.provide(
		'lake_then_read_render_b64',
		b64(render(LakeThenReadPage as unknown as Component).body)
	);
	project.provide(
		'hover_then_read_render_b64',
		b64(render(HoverThenRead, { props: { read: () => '3' } }).body)
	);
	project.provide(
		'kept_then_read_render_b64',
		b64(render(KeptThenRead, { props: { read: () => '3' } }).body)
	);
	project.provide(
		'file_then_read_render_b64',
		b64(render(FileThenRead, { props: { read: () => '3' } }).body)
	);
	project.provide(
		'state_then_read_render_b64',
		b64(render(StateThenRead, { props: { read: () => '3' } }).body)
	);
	project.provide(
		'fields_then_read_render_b64',
		b64(render(FieldsThenRead, { props: { read: () => '3' } }).body)
	);
	project.provide(
		'rows_then_read_render_b64',
		b64(render(RowsThenRead, { props: { read: () => '3' } }).body)
	);
	project.provide(
		'each_names_then_read_render_b64',
		b64(render(EachNamesThenRead, { props: { nm: ['a', 'b'], read: () => '3' } }).body)
	);
	project.provide(
		'each_wholes_then_read_render_b64',
		b64(render(EachWholesThenRead, { props: { nm: ['a', 'b'], read: () => '3' } }).body)
	);
	project.provide(
		'html_then_read_render_b64',
		b64(render(HtmlThenReadServer, { props: { read: () => '3' } }).body)
	);
	project.provide(
		'throws_on_mount_render_b64',
		b64(render(ThrowsOnMount, { props: { text: 'one' } }).body)
	);
	// two islands with a <svelte:head> style each: the page head holds their blocks in this order
	const head_a = render(HeadStyle, { props: { name: 'a' } });
	const head_b = render(HeadStyle, { props: { name: 'b' } });
	project.provide('head_style_head_b64', b64(`${head_a.head}${head_b.head}`));
	project.provide(
		'head_style_body_b64',
		b64(
			`${island(HEAD_STYLE, head_a.body, { name: 'a' })}${island(HEAD_STYLE, head_b.body, { name: 'b' })}`
		)
	);
	project.provide('probe_render_b64', b64(render(NestedProbe).body));
	project.provide(
		'counter_seedref_ssr_b64',
		b64(
			island_seed_ref(
				COUNTER,
				body,
				{ counter: { start: 3, pad: 'seed data the island does not read '.repeat(4) } },
				['counter'],
				'0123456789abcdef'
			)
		)
	);
	project.provide(
		'counter_tail_ssr_b64',
		b64(island_tail(COUNTER, body, props, 'feedfacecafebeef'))
	);
	project.provide(
		'counter_tail_legacy_ssr_b64',
		b64(island_tail(COUNTER, body, props, 'feedfacecafebee0', true))
	);
	// JSON lane: the sidecar is plain JSON with a seed reference written the JSON way? No — a seed
	// reference needs devalue's type tag, so the JSON lane carries PLAIN props (`{ start: 3 }`) and a
	// plain JSON seed; both parse with `JSON.parse`.
	project.provide(
		'counter_json_lane_ssr_b64',
		b64(
			`<ogygia-region wake="load" entry="${COUNTER}" data-og-fp="0000aaaa1111bbbb">${body}</ogygia-region><p data-filler>content</p>${keyed_sidecar('0000aaaa1111bbbb', JSON.stringify(props), { json: true })}${seed_script(
				{
					url: 'http://localhost/',
					params: {},
					route: { id: '/' },
					status: 200,
					data: { greeting: 'json seed' }
				},
				true
			)}`
		)
	);
	// The real wrapper (Region.svelte) renders the lake + the island's shell here — the browser test
	// hydrates the same component over it, so both legs are the library's own code.
	project.provide('lake_kit_ssr_b64', b64(render_on_kit_page(LakeKitHost as unknown as Component)));
	project.provide(
		'lake_kit_empty_ssr_b64',
		b64(render_on_kit_page(LakeKitEmptyHost as unknown as Component))
	);
	project.provide('hole_kit_ssr_b64', b64(render_on_kit_page(HoleKitHost as unknown as Component)));
	// The page-reading island inside a lake: the server saw a full `page.data` (Kit's load ran), so
	// its SSR took the `{:else if markup}` branch. The island's shim is seeded here the way the SSR
	// pass sees Kit's page; the browser test then asks what the client does before Kit's thread exists.
	set_page({ data: { searchBarMarkup: '<i data-testid="search">search</i>' } });
	try {
		project.provide(
			'lake_page_reader_ssr_b64',
			b64(render_on_kit_page(LakePageReaderHost as unknown as Component))
		);
	} finally {
		reset_page();
	}

	// 21 heavy islands: 18 out of the viewport come FIRST in document order (absolutely positioned
	// far below), the 3 in-viewport ones LAST — so viewport-first and document-first disagree.
	const heavy = (n: number, top: number) =>
		`<div style="position:absolute;top:${top}px;left:0">${island(HEAVY, render(Heavy, { props: { n } }).body, { n })}</div>`;
	let schedule = '';
	for (let i = 0; i < 18; i++) schedule += heavy(i, 4000 + i * 40);
	for (let i = 18; i < 21; i++) schedule += heavy(i, (i - 18) * 40);
	project.provide('heavy_schedule_ssr_b64', b64(schedule));

	project.provide('seed_nav_a_html_b64', b64(seed_nav_document(body, 3, 'aaaaaaaaaaaaaaaa')));
	project.provide(
		'seed_nav_b_html_b64',
		b64(seed_nav_document(render(Counter, { props: { start: 7 } }).body, 7, 'bbbbbbbbbbbbbbbb'))
	);

	// A woken hole's answer as the endpoint renders it (hooks.ts `#render_component`, in the context
	// its capability's signed `w=1` asks for)
	project.provide(
		'woken_hole_answer_b64',
		b64(
			render(WokenHoleCard as unknown as Component, {
				context: hole_answer_context(true, 'abcdef012345')
			}).body
		)
	);
	project.provide('nest_page_ssr_b64', b64(render(NestPage as unknown as Component).body));
	project.provide(
		'lake_island_page_ssr_b64',
		b64(render(LakeIslandPage as unknown as Component).body)
	);
	project.provide(
		'lake_throws_page_ssr_b64',
		b64(render(LakeThrowsPage as unknown as Component).body)
	);
	project.provide('region_hydrate_cases_b64', b64(JSON.stringify(render_hydrate_cases())));
	project.provide(
		'html_beside_ssr_b64',
		b64(
			island(HTML_BESIDE, render(HtmlBesideServer as unknown as Component).body, {}, 'interaction')
		)
	);
}
