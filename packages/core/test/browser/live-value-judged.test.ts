import { afterEach, expect, test } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import RegionUnder from '../_fixtures/RegionUnder.svelte';
import RegionSet from '../_fixtures/RegionSet.svelte';
import { REGION_BRAND } from '../../src/region.ts';
import { frameAddress, mark_written } from '../../src/frame.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import { _reset, peek, stamp, write } from '../_frames.ts';
import { region_props } from '../_region-settings.ts';
import { proxied } from './_held-proxy.svelte.ts';

type Props = Record<string, unknown>;

const URL_A = '/__ogygia__?id=livejudged&props=W3t9XQ&exp=9999999999&sig=stub';
const A = frameAddress(URL_A);
const apps: Array<Record<string, unknown>> = [];

afterEach(async () => {
	for (const app of apps.splice(0)) await unmount(app);
	document.body.innerHTML = '';
	_reset();
});

/** A held static value as it reaches a region without a decode writing it to the store. */
function value(html: string, version?: number): Props {
	return {
		[REGION_BRAND]: true,
		kind: 'deferred',
		id: 'livejudged',
		props: {},
		url: URL_A,
		module: '',
		html,
		...(version === undefined ? {} : { version })
	};
}

/** A held static value as transport decodes it: written to the store, its order on the value. */
function decoded(html: string): Props {
	const v = value(html);
	const order = { v: stamp() };
	write({ a: A, ...order, html });
	mark_written(v, order);
	return v;
}

function show(of: Props): HTMLElement {
	const target = document.body.appendChild(document.createElement('div'));
	bootDev();
	apps.push(
		mount(RegionUnder as unknown as Component<Props>, {
			target,
			props: { regions: [region_props({ of })] }
		})
	);
	flushSync();
	return target;
}

function held(first: Props): { target: HTMLElement; set: (of: Props) => void } {
	const target = document.body.appendChild(document.createElement('div'));
	bootDev();
	const app = mount(RegionSet as unknown as Component<{ first: Props }>, {
		target,
		props: { first: region_props({ of: first }) }
	}) as Record<string, unknown> & { set: (r: Props) => void };
	apps.push(app);
	flushSync();
	return {
		target,
		set: (of) => {
			app.set(region_props({ of }));
			flushSync();
		}
	};
}

const text = (el: Element) => el.querySelector('[data-tick]')?.textContent;
const settle = () => new Promise((r) => setTimeout(r, 50));
// (the first region of a file loads the live program and its chunks cold)
const FIRST = { timeout: 10_000 };

for (const [how, give] of [
	['as it was decoded', (v: Props) => v],
	['through a $state proxy', (v: Props) => proxied(v)],
	['as a spread copy', (v: Props) => ({ ...v })]
] as const)
	test(`a decoded value put back ${how} after the store moved past shows the store’s answer`, async () => {
		const v = decoded('<p data-tick>old</p>');
		const r = held(give(v));
		await expect.poll(() => text(r.target), FIRST).toBe('old');
		write({ a: A, v: stamp(), html: '<p data-tick>new</p>' });
		await expect.poll(() => text(r.target), { timeout: 2_000 }).toBe('new');
		r.set(give(v));
		await settle();
		expect(text(r.target)).toBe('new');
	});

test('a held value no decode wrote does not repaint an answer the store holds when it reaches a second region', async () => {
	const v = value('<p data-tick>old</p>');
	const one = show(v);
	await expect.poll(() => text(one), FIRST).toBe('old');
	write({ a: A, v: stamp(), html: '<p data-tick>new</p>' });
	await expect.poll(() => text(one), { timeout: 2_000 }).toBe('new');
	const two = show(v);
	await settle();
	expect([text(one), text(two)]).toEqual(['new', 'new']);
});

test('a held value no decode wrote keeps its data version, so an older one does not beat newer data in the store', async () => {
	write({ a: A, v: stamp(), d: 10, html: '<p data-tick>d10</p>' });
	const one = show(value('<p data-tick>d5</p>', 5));
	await expect.poll(() => text(one), FIRST).toBe('d10');
	expect(peek(A)?.d).toBe(10);
});

test('a held value no decode wrote loses to a fetch asked before it reached its region', async () => {
	write({ a: A, v: stamp(), html: '<p data-tick>first</p>' });
	const asked = stamp();
	const one = show(value('<p data-tick>pageload</p>'));
	await expect.poll(() => text(one), FIRST).toBe('first');
	write({ a: A, v: asked, html: '<p data-tick>fetched</p>' });
	await settle();
	expect(text(one)).toBe('fetched');
});

test('an answer a navigation asked before its page shows over a held value no decode wrote that came with the page', async () => {
	const asked = stamp();
	runtime_session.reset();
	const one = show(value('<p data-tick>with the page</p>'));
	await expect.poll(() => text(one), FIRST).toBe('with the page');
	write({ a: A, v: asked, html: '<p data-tick>batch</p>' });
	await settle();
	expect(text(one)).toBe('batch');
});

test('a region’s next held value no decode wrote shows over the answer it replaces', async () => {
	const r = held(value('<p data-tick>one</p>'));
	await expect.poll(() => text(r.target), FIRST).toBe('one');
	r.set(value('<p data-tick>two</p>'));
	await expect.poll(() => text(r.target), { timeout: 2_000 }).toBe('two');
});

test('two held values no decode wrote at one address: a region given the second as its next value shows it, as the region given it first does', async () => {
	const r = held(value('<p data-tick>U</p>'));
	await expect.poll(() => text(r.target), FIRST).toBe('U');
	const v = value('<p data-tick>V</p>');
	const two = show(v);
	await settle();
	const first_seen = text(two);
	r.set(v);
	await settle();
	expect([first_seen, text(r.target), text(two)]).toEqual(['V', 'V', 'V']);
});

test('a held value carried to a later page does not repaint an answer the store holds there', async () => {
	const v = value('<p data-tick>old</p>');
	const one = show(v);
	await expect.poll(() => text(one), FIRST).toBe('old');
	runtime_session.reset();
	write({ a: A, v: stamp(), html: '<p data-tick>new</p>' });
	await expect.poll(() => text(one), { timeout: 2_000 }).toBe('new');
	const two = show(v);
	await settle();
	expect([text(one), text(two)]).toEqual(['new', 'new']);
});
