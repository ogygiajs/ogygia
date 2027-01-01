// What each slot keeps to be rebuilt from: its markup as the server's markup reaches the page, before
// any island in it wakes, never what the live DOM became (#2429, #2526).
import { beforeAll, beforeEach, expect, inject, test } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import { from_b64 } from './b64.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { load_devalue } from '../../src/runtime/devalue-lane.ts';
import { hydrate_island } from '../../src/runtime/hydrate-core.ts';
import { answer_slots, give_answer_slots, keep_slots } from '../../src/runtime/slot-keep.ts';
import { install_rules, note_mount, note_unmount, runtime_rules } from '../../src/runtime/rules.ts';
import { SLOT_HTML } from '../../src/wire-markup.ts';
import { morph_children } from '../../src/runtime/morph.ts';
import { reconcile_body } from '../../src/runtime/reconcile.ts';
import { revive_region_snippet } from '../../src/region-snippet.ts';
import Counter from './fixtures/Counter.svelte';
import RenderSnippet from './fixtures/RenderSnippet.svelte';

install_rules(false);

beforeAll(async () => {
	init(link_boot());
	await load_devalue();
});

beforeEach(() => {
	document.body.innerHTML = '';
});

const kept = (el: Element | null) =>
	(el as (Element & { [SLOT_HTML]?: string }) | null)?.[SLOT_HTML];

function region_of(live: string): HTMLElement {
	const el = document.createElement('ogygia-region');
	el.innerHTML = live;
	document.body.append(el);
	return el;
}

test('every slot keeps its own markup as the page has it, nested slots too', () => {
	const server =
		'<ogygia-slot data-og-slot="a"><p>a</p><ogygia-slot data-og-slot="b"><p>b</p></ogygia-slot></ogygia-slot><ogygia-slot data-og-slot="c"><p>c</p></ogygia-slot>';
	const r = region_of(server);
	keep_slots(r);
	const [a, b, c] = r.querySelectorAll('ogygia-slot');
	expect(kept(a)).toBe(
		'<ogygia-slot data-og-slot="a"><p>a</p><ogygia-slot data-og-slot="b"><p>b</p></ogygia-slot></ogygia-slot>'
	);
	expect(kept(b)).toBe('<ogygia-slot data-og-slot="b"><p>b</p></ogygia-slot>');
	expect(kept(c)).toBe('<ogygia-slot data-og-slot="c"><p>c</p></ogygia-slot>');
});

test('a slot that kept its markup keeps it when an island in it later changed the page', () => {
	const r = region_of('<ogygia-slot data-og-slot="a"><p>first</p></ogygia-slot>');
	keep_slots(r);
	r.querySelector('p')!.textContent = 'woken';
	keep_slots(r);
	expect(kept(r.querySelector('ogygia-slot'))).toBe(
		'<ogygia-slot data-og-slot="a"><p>first</p></ogygia-slot>'
	);
});

test('a slot keeps its markup whatever the size of the island around it', () => {
	const filler = 'x'.repeat(600_000);
	const r = region_of(`<p>${filler}</p><ogygia-slot data-og-slot="a"><b>server</b></ogygia-slot>`);
	keep_slots(r);
	expect(kept(r.querySelector('ogygia-slot'))).toBe(
		'<ogygia-slot data-og-slot="a"><b>server</b></ogygia-slot>'
	);
});

test("an answer's slots are kept by id, so a slot a morph kept from the old page gets the answer's markup", () => {
	const r = region_of('<ogygia-slot data-og-slot="a"><p>old</p></ogygia-slot>');
	keep_slots(r);
	const answer = document.createElement('template');
	answer.innerHTML = '<ogygia-slot data-og-slot="a"><p>new</p></ogygia-slot>';
	const slots = answer_slots(answer.content);
	r.querySelector('p')!.textContent = 'new, then woken';
	give_answer_slots(r, slots);
	expect(kept(r.querySelector('ogygia-slot'))).toBe(
		'<ogygia-slot data-og-slot="a"><p>new</p></ogygia-slot>'
	);
});

const SERVER_SLOT = '<ogygia-slot data-og-slot="s"><b>server</b></ogygia-slot>';
const slot_rule = () =>
	runtime_rules
		.broken()
		.filter((b) => b.code === 'rule_slot_markup_kept')
		.map((b) => b.detail);

function placed_with_slot(): { region: HTMLElement; copy: string } {
	document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
	const region = document.querySelector('ogygia-region') as HTMLElement;
	region.insertAdjacentHTML('beforeend', SERVER_SLOT);
	keep_slots(region);
	const copy = region.innerHTML;
	region.querySelector('ogygia-slot b')!.textContent = 'changed by a script';
	return { region, copy };
}

test('an island hydrating after a script changed its slot still re-creates the slot from the markup kept when the page arrived', () => {
	const { region, copy } = placed_with_slot();
	const app = hydrate_island(
		region,
		'/counter',
		{ default: Counter as unknown as Component<Record<string, unknown>> },
		copy,
		false
	);
	expect(app).not.toBeNull();
	expect(kept(region.querySelector('ogygia-slot'))).toBe(SERVER_SLOT);
	note_mount(region);
	try {
		expect(slot_rule()).toEqual([]);
	} finally {
		note_unmount(region);
	}
});

test('a mounted island with a slot that kept no markup breaks the rule', () => {
	document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
	const region = document.querySelector('ogygia-region') as HTMLElement;
	region.insertAdjacentHTML('beforeend', SERVER_SLOT);
	region.setAttribute('entry', '/counter');
	note_mount(region);
	try {
		expect(slot_rule()).toEqual(['/counter has slot s with no markup kept']);
	} finally {
		note_unmount(region);
	}
});

test("a slot inside an island nested in the mounted one is that island's to keep, not a broken rule", () => {
	const r = region_of(
		'<ogygia-region entry="/inner"><ogygia-slot data-og-slot="n"><p>x</p></ogygia-slot></ogygia-region>'
	);
	note_mount(r);
	try {
		expect(slot_rule()).toEqual([]);
	} finally {
		note_unmount(r);
	}
});

test('a slot a navigation keeps holds the next page’s markup to be rebuilt from, never the page it left (#2526)', () => {
	const page = (text: string) =>
		`<ogygia-region entry="./layout.js" wake="interaction" data-og-fp="0123456789abcdef"><ogygia-slot data-og-slot="og1"><p>${text}</p></ogygia-slot></ogygia-region>`;
	document.body.innerHTML = page('page A');
	keep_slots(document.body);
	const slot = document.querySelector('ogygia-slot')!;
	const next = new DOMParser().parseFromString(
		`<!doctype html><body>${page('page B')}</body>`,
		'text/html'
	).body;
	reconcile_body(document.body, next, morph_children);
	expect(document.querySelector('ogygia-slot')).toBe(slot);
	expect(slot.innerHTML).toBe('<p>page B</p>');
	expect(kept(slot)).toBe('<ogygia-slot data-og-slot="og1"><p>page B</p></ogygia-slot>');
});

test('a slot inside an island already awake, which a navigation does not enter, keeps the markup it shows, not the next page’s (#2526)', () => {
	const page = (text: string, woken: boolean) =>
		`<ogygia-region entry="./layout.js" wake="interaction" data-og-fp="0123456789abcdef"${woken ? ' data-hydrated' : ''}><ogygia-slot data-og-slot="og1"><p>${text}</p></ogygia-slot></ogygia-region>`;
	document.body.innerHTML = page('page A', true);
	keep_slots(document.body);
	const slot = document.querySelector('ogygia-slot')!;
	const next = new DOMParser().parseFromString(
		`<!doctype html><body>${page('page B', false)}</body>`,
		'text/html'
	).body;
	reconcile_body(document.body, next, morph_children);
	expect(document.querySelector('ogygia-slot')).toBe(slot);
	expect(slot.innerHTML).toBe('<p>page A</p>');
	expect(kept(slot)).toBe('<ogygia-slot data-og-slot="og1"><p>page A</p></ogygia-slot>');
});

test('a slot snippet re-created after its slot changed renders the markup the slot kept, every time', () => {
	const r = region_of('<ogygia-slot data-og-slot="re"><p>server</p></ogygia-slot>');
	keep_slots(r);
	r.querySelector('p')!.textContent = 'woken';
	const render = () => {
		const target = document.createElement('div');
		document.body.append(target);
		const app = mount(RenderSnippet, {
			target,
			props: { s: revive_region_snippet({ m: 'slot', id: 're' }) }
		});
		flushSync();
		return { target, app };
	};
	const first = render();
	expect(first.target.innerHTML).toContain('<p>server</p>');
	r.remove();
	first.target.querySelector('p')!.textContent = 'woken again';
	const second = render();
	expect(second.target.innerHTML).toContain('<p>server</p>');
	void unmount(first.app);
	void unmount(second.app);
});
