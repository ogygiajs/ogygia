import { afterEach, beforeAll, describe, expect, inject, test, vi } from 'vitest';
import type { Component } from 'svelte';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { load_devalue } from '../../src/runtime/devalue-lane.ts';
import {
	hydrate_island,
	repair_if_drifted,
	sequence_differs
} from '../../src/runtime/hydrate-core.ts';
import { morph_children } from '../../src/runtime/morph.ts';
import { attributes_writer, owner_of } from '../../src/runtime/ownership.ts';
import { ours_on_kit_document, region_ssr_truncated } from '../../src/runtime/region-attrs.ts';
import { neutralize_head_hydration_markers } from '../../src/runtime/head-copies.ts';
import { add_head_owners, head_owners } from '../../src/head-owners.ts';
import { hold, lake_state, release } from '../../src/runtime/lakes.ts';
import { pristine_ssr_of } from '../../src/runtime/core.ts';
import { parse_region_html, region_fragment } from './_html.ts';

beforeAll(async () => {
	init(link_boot());
	await load_devalue();
});

afterEach(() => {
	document.body.innerHTML = '';
	document.head.innerHTML = '';
	vi.restoreAllMocks();
});

const parsed = (html: string): Node[] => Array.from(parse_region_html(html).childNodes);

const want_of = (html: string): Element => {
	const w = parse_region_html(html).ownerDocument.createElement('ogygia-region');
	w.appendChild(parse_region_html(html));
	return w;
};

// Rows 12 and 13 (post-SSR server transforms) are in
// packages/rewrite/test/browser/dom-ownership-matrix.test.ts: they need the rewrite package.
describe('the DOM-ownership matrix: past incidents as named rows', () => {
	test('row 1 — DSD middleware re-serialized regions after SSR (anchors eaten): the zero-survivor detector says recovered', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const region = document.createElement('ogygia-region');
		region.innerHTML = '<!--[--><p>server</p><!--]-->';
		document.body.append(region);
		let runs = 0;
		const mod = {
			default: (() => {
				runs++;
				if (runs <= 2) throw new TypeError('the walk broke');
			}) as unknown as Component<Record<string, unknown>>
		};
		expect(hydrate_island(region, '/matrix-1', mod, null, true)).not.toBeNull();
		expect(region.hasAttribute('data-og-recovered')).toBe(true);
		expect(warn.mock.calls.flat().join('\n')).toContain('hydration_discarded');
	});

	test('row 2 — a web-component runtime reshaped Kit-owned light DOM before Kit hydrated: lakes remember and refill', () => {
		document.body.innerHTML =
			'<ogygia-region wake="load" data-host><ogygia-region wake="none" entry="matrix-2"><p>lake</p></ogygia-region></ogygia-region>';
		const host = document.querySelector('[data-host]')!;
		const lake = host.querySelector('ogygia-region[wake="none"]')!;
		const html = lake.innerHTML;
		const held = hold(host);
		expect(held).toHaveLength(1);
		// the runtime's reshape: the lake Kit hydrates is a new, empty element
		const fresh = lake.cloneNode(false) as Element;
		lake.replaceWith(fresh);
		release(host, held);
		expect(fresh.innerHTML).toBe(html);
		expect(lake_state.lake_settled(fresh)).toBe(true);
	});

	test('row 3 — a design-system script stripped whitespace inside a sleeping island: the repair restores the sequence and keeps the elements', () => {
		const server = ' <span class="a">a</span> <span class="b">b</span> ';
		const region = document.createElement('div');
		region.innerHTML = server;
		document.body.append(region);
		const a = region.querySelector('.a');
		for (const n of Array.from(region.childNodes)) if (n.nodeType === 3) n.remove();
		const out = repair_if_drifted(region, server);
		expect(out.repaired).toBe(true);
		expect(sequence_differs(region, want_of(server))).toBe(false);
		expect(region.querySelector('.a')).toBe(a);
	});

	test('row 4 — a hole morph stripped a popover a dropdown set on itself: a self-owned host keeps its own attributes', () => {
		const parent = document.createElement('div');
		parent.innerHTML = '<x-drop id="p" popover="manual" class="hydrated"><b>own</b></x-drop>';
		document.body.append(parent);
		const drop = parent.firstElementChild as HTMLElement;
		drop.attachShadow({ mode: 'open' });
		morph_children(parent, parsed('<x-drop id="p" class="render"><i>new</i></x-drop>'));
		expect(parent.firstElementChild).toBe(drop);
		expect(drop.getAttribute('popover')).toBe('manual');
		expect(drop.className).toBe('hydrated');
		expect(attributes_writer(drop)).toBe('element');
		expect(owner_of(drop)).toBe('walk');
	});

	test('row 5 — a hole morph removed a component’s slotted light DOM: a self-owned host keeps the children it gave itself', () => {
		const parent = document.createElement('div');
		parent.innerHTML = '<x-btn id="b"><i data-icon>person</i></x-btn>';
		document.body.append(parent);
		const btn = parent.firstElementChild as HTMLElement;
		btn.attachShadow({ mode: 'open' });
		const icon = btn.firstChild;
		morph_children(parent, parsed('<x-btn id="b"></x-btn>'));
		expect(parent.firstElementChild).toBe(btn);
		expect(btn.firstChild).toBe(icon);
	});

	test('row 6 — replaceChildren destroyed an open upgraded nav-menu item: the morph keeps its identity and grafts the answer in', () => {
		const parent = document.createElement('div');
		parent.innerHTML = '<x-menu id="m"><span data-top>Top</span></x-menu>';
		document.body.append(parent);
		const item = parent.firstElementChild as HTMLElement;
		item.attachShadow({ mode: 'open' });
		item.setAttribute('data-open', 'true');
		morph_children(
			parent,
			parsed('<x-menu id="m"><span data-top>Top</span><a data-deep>Deep</a></x-menu>')
		);
		expect(parent.firstElementChild).toBe(item);
		expect(item.getAttribute('data-open')).toBe('true');
		expect(item.querySelector('[data-deep]')?.textContent).toBe('Deep');
	});

	test('row 7 — the morph wrote a fresh id and scope class over a live host: an upgraded host keeps its attributes', () => {
		const parent = document.createElement('div');
		parent.innerHTML = '<x-hero class="hydrated sc-live" id="live"></x-hero>';
		document.body.append(parent);
		const host = parent.firstElementChild as HTMLElement;
		host.attachShadow({ mode: 'open' });
		morph_children(parent, parsed('<x-hero class="render sc-dead" id="render"></x-hero>'));
		expect(host.getAttribute('class')).toBe('hydrated sc-live');
		expect(host.getAttribute('id')).toBe('live');
	});

	test('row 8 — keep-children left a nested component’s residue where Svelte’s cursor landed: repair removes it and names the conflict', () => {
		const region = document.createElement('div');
		region.innerHTML =
			'<!--[--><details><summary>s</summary><i data-own>residue</i></details><!--]-->';
		document.body.append(region);
		const server = '<!--[--><details><summary>s</summary></details><!--]-->';
		const out = repair_if_drifted(region, server);
		expect(out.repaired).toBe(true);
		expect(region.querySelector('details i')).toBeNull();
		expect(out.conflict).toContain('<details>');
	});

	test('row 9 — a foreign upgrade ran over a hole answer before its nested island snapshotted: the island captures pristine server bytes', () => {
		const { frag } = region_fragment(
			'<ogygia-region entry="/m9.js" wake="load"> <span>a</span> <x-icon></x-icon> </ogygia-region>'
		);
		const island = frag.querySelector('ogygia-region')!;
		const pristine = pristine_ssr_of(island)!;
		expect(pristine).toMatch(/<\/span>\s+<x-icon>/);
		for (const n of Array.from(island.childNodes))
			if (n.nodeType === 3 && !n.textContent?.trim()) n.remove();
		expect(pristine_ssr_of(island)).toBe(pristine);
	});

	test('row 10 — third-party head pollution broke Svelte’s head walk: open markers are neutralized, rendered elements stay', () => {
		const HASH = 'svelte-1abc23';
		document.head.innerHTML = `<!--${HASH}--><link rel="preload" href="/hero.avif" as="image"><script data-foreign-inject></script><!----><title>Page</title>`;
		neutralize_head_hydration_markers();
		const comments = [...document.head.childNodes]
			.filter((n): n is Comment => n.nodeType === 8)
			.map((c) => c.data);
		expect(comments).not.toContain(HASH);
		expect(document.head.querySelector('link[rel="preload"]')).not.toBeNull();
		expect(document.head.querySelector('script[data-foreign-inject]')).not.toBeNull();
	});

	test('row 11 — merge_head fought <svelte:head>: the head owner registry merges owners, each once', () => {
		const meta = document.createElement('meta');
		meta.setAttribute('data-og-owner', 'fp-a');
		add_head_owners(meta, ['fp-b', 'fp-a', '']);
		expect(head_owners(meta)).toEqual(['fp-a', 'fp-b']);
	});

	test('row 14 — Kit’s hydration vs ogygia: deferred regions and those inside opaque regions are ours, plain islands are Kit’s', () => {
		const box = document.createElement('div');
		box.innerHTML =
			'<ogygia-region render="defer"><p>hole</p></ogygia-region><ogygia-region wake="load"><p>island</p></ogygia-region><ogygia-region wake="none"><ogygia-region wake="load"><p>in lake</p></ogygia-region></ogygia-region>';
		const [hole, island, lake] = Array.from(box.children) as HTMLElement[];
		expect(ours_on_kit_document(hole)).toBe(true);
		expect(ours_on_kit_document(island)).toBe(false);
		expect(ours_on_kit_document(lake.querySelector('ogygia-region')!)).toBe(true);
	});

	test('row 15 — Svelte’s parser hoisted a block island out of <p>: the truncated envelope is flagged', () => {
		const hoisted = document.createElement('ogygia-region');
		hoisted.innerHTML = '<!--[0--><!--[-->';
		expect(region_ssr_truncated(hoisted)).toBe(true);
		const ok = document.createElement('ogygia-region');
		ok.innerHTML = '<!--[0--><!--[--><span>ok</span><!--]--><!--]-->';
		expect(region_ssr_truncated(ok)).toBe(false);
	});
});
