import { afterEach, expect, test } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import RegionUnder from '../_fixtures/RegionUnder.svelte';
import RegionSet from '../_fixtures/RegionSet.svelte';
import { REGION_BRAND } from '../../src/region.ts';
import { frameAddress } from '../../src/frame.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import { _reset, peek, stamp, write } from '../_frames.ts';
import { region_props } from '../_region-settings.ts';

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

const text = (el: Element) => el.querySelector('[data-tick]')?.textContent;
const settle = () => new Promise((r) => setTimeout(r, 50));

test('a held value no decode wrote is judged once, so a second region showing it after the store moved past shows the store’s answer', async () => {
	const v = value('<p data-tick>old</p>');
	const one = show(v);
	await expect.poll(() => text(one), { timeout: 2_000 }).toBe('old');
	write({ a: A, v: stamp(), html: '<p data-tick>new</p>' });
	await expect.poll(() => text(one), { timeout: 2_000 }).toBe('new');
	const two = show(v);
	await settle();
	expect([text(one), text(two)]).toEqual(['new', 'new']);
});

test('a held value no decode wrote keeps its data version, so an older one does not beat newer data in the store', async () => {
	write({ a: A, v: stamp(), d: 10, html: '<p data-tick>d10</p>' });
	const one = show(value('<p data-tick>d5</p>', 5));
	await settle();
	expect([text(one), peek(A)?.d]).toEqual(['d10', 10]);
});

test('a held value that came with the page loses to a fetch the page asked before it reached its region', async () => {
	write({ a: A, v: stamp(), html: '<p data-tick>first</p>' });
	const asked = stamp();
	const one = show(value('<p data-tick>pageload</p>'));
	write({ a: A, v: asked, html: '<p data-tick>fetched</p>' });
	await settle();
	expect(text(one)).toBe('fetched');
});

test('a region’s next held value no decode wrote shows over the answer it replaces', async () => {
	const target = document.body.appendChild(document.createElement('div'));
	bootDev();
	const app = mount(RegionSet as unknown as Component<{ first: Props }>, {
		target,
		props: { first: region_props({ of: value('<p data-tick>one</p>') }) }
	}) as Record<string, unknown> & { set: (r: Props) => void };
	apps.push(app);
	flushSync();
	await expect.poll(() => text(target), { timeout: 2_000 }).toBe('one');
	app.set(region_props({ of: value('<p data-tick>two</p>') }));
	flushSync();
	await expect.poll(() => text(target), { timeout: 2_000 }).toBe('two');
});

test('a held value no decode wrote, first shown on a later page, shows over an answer an earlier page left', async () => {
	write({ a: A, v: stamp(), html: '<p data-tick>earlier page</p>' });
	runtime_session.reset();
	const one = show(value('<p data-tick>this page</p>'));
	await settle();
	expect(text(one)).toBe('this page');
});

test('a held value carried to a later page is not judged again there', async () => {
	const v = value('<p data-tick>old</p>');
	const one = show(v);
	await expect.poll(() => text(one), { timeout: 2_000 }).toBe('old');
	runtime_session.reset();
	write({ a: A, v: stamp(), html: '<p data-tick>new</p>' });
	await expect.poll(() => text(one), { timeout: 2_000 }).toBe('new');
	const two = show(v);
	await settle();
	expect([text(one), text(two)]).toEqual(['new', 'new']);
});
