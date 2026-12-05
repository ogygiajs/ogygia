// What each slot of a hydrating island keeps to be rebuilt from: the copy the hydrate trusts, never
// what the live DOM became (#2429).
import { beforeAll, beforeEach, expect, test } from 'vitest';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { keep_slot_markup } from '../../src/runtime/hydrate-core.ts';
import { SLOT_HTML } from '../../src/wire-markup.ts';

beforeAll(() => {
	init(link_boot());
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
