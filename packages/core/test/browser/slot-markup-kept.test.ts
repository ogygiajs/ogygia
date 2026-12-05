// What each slot of a hydrating island keeps to be rebuilt from: the copy the hydrate trusts, never
// what the live DOM became (#2429).
import { beforeAll, beforeEach, expect, inject, test } from 'vitest';
import type { Component } from 'svelte';
import { from_b64 } from './b64.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { load_devalue } from '../../src/runtime/devalue-lane.ts';
import { hydrate_island, keep_slot_markup } from '../../src/runtime/hydrate-core.ts';
import { install_rules, note_mount, note_unmount, runtime_rules } from '../../src/runtime/rules.ts';
import { SLOT_HTML } from '../../src/wire-markup.ts';
import Counter from './fixtures/Counter.svelte';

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

test('a slot keeps the server copy, not the live content an island inside it changed', () => {
	const r = region_of('<ogygia-slot data-og-slot="a"><b>woken</b></ogygia-slot>');
	keep_slot_markup(r, '<ogygia-slot data-og-slot="a"><i>server</i></ogygia-slot>');
	expect(kept(r.querySelector('ogygia-slot'))).toBe(
		'<ogygia-slot data-og-slot="a"><i>server</i></ogygia-slot>'
	);
});

test('every slot keeps its own server markup, nested slots too', () => {
	const server =
		'<ogygia-slot data-og-slot="a"><p>a</p><ogygia-slot data-og-slot="b"><p>b</p></ogygia-slot></ogygia-slot><ogygia-slot data-og-slot="c"><p>c</p></ogygia-slot>';
	const r = region_of(server.replaceAll('<p>', '<p class="woken">'));
	keep_slot_markup(r, server);
	const [a, b, c] = r.querySelectorAll('ogygia-slot');
	expect(kept(a)).toBe(
		'<ogygia-slot data-og-slot="a"><p>a</p><ogygia-slot data-og-slot="b"><p>b</p></ogygia-slot></ogygia-slot>'
	);
	expect(kept(b)).toBe('<ogygia-slot data-og-slot="b"><p>b</p></ogygia-slot>');
	expect(kept(c)).toBe('<ogygia-slot data-og-slot="c"><p>c</p></ogygia-slot>');
});

test('a slot the server copy does not hold keeps nothing: its own host keeps it', () => {
	const r = region_of('<ogygia-slot data-og-slot="later"><p>x</p></ogygia-slot>');
	keep_slot_markup(r, '<p>no slots</p>');
	expect(kept(r.querySelector('ogygia-slot'))).toBeUndefined();
});

test('with no server copy a slot keeps the region as the hydrate finds it', () => {
	const r = region_of('<ogygia-slot data-og-slot="a"><p>x</p></ogygia-slot>');
	keep_slot_markup(r, null);
	expect(kept(r.querySelector('ogygia-slot'))).toBe(
		'<ogygia-slot data-og-slot="a"><p>x</p></ogygia-slot>'
	);
});

test('a slot that kept its markup keeps it through a later hydrate', () => {
	const r = region_of('<ogygia-slot data-og-slot="a"><p>x</p></ogygia-slot>');
	keep_slot_markup(r, '<ogygia-slot data-og-slot="a"><p>first</p></ogygia-slot>');
	keep_slot_markup(r, '<ogygia-slot data-og-slot="a"><p>second</p></ogygia-slot>');
	expect(kept(r.querySelector('ogygia-slot'))).toBe(
		'<ogygia-slot data-og-slot="a"><p>first</p></ogygia-slot>'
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
	const copy = region.innerHTML;
	region.querySelector('ogygia-slot b')!.textContent = 'changed by a script';
	return { region, copy };
}

test('an island hydrating from its server copy keeps each slot from that copy, not from the page a script changed', () => {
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
	const { region } = placed_with_slot();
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
