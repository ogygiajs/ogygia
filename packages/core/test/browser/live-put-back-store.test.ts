import { afterEach, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset, peek, stamp, write } from '../_frames.ts';
import { frameAddress, type FrameOrder } from '../../src/frame.ts';

type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
		url?: string;
		written?: FrameOrder;
	}): Promise<void>;
};

afterEach(() => {
	document.body.innerHTML = '';
	_reset();
});

const URL_A = '/__ogygia__?id=liveputback&props=W3t9XQ&exp=9999999999&sig=stub';
const text = (el: Element) => el.querySelector('[data-tick]')?.textContent;
const settle = () => new Promise((r) => setTimeout(r, 50));

function region(): LiveRegion {
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev();
	return el;
}

test('two held regions at one address show what the store holds after one is put back, when versioned and unversioned answers mix', async () => {
	const one = region();
	const two = region();
	const written = { v: stamp(), d: 2 };
	write({ a: frameAddress(URL_A), ...written, html: '<p data-tick>v1d2</p>' });
	const value = {
		id: 'a',
		module: '',
		props: {},
		html: '<p data-tick>v1d2</p>',
		url: URL_A,
		written
	};
	await one.applyLive({ ...value });
	await two.applyLive({ ...value });
	write({ a: frameAddress(URL_A), v: stamp(), html: '<p data-tick>v2none</p>' });
	write({ a: frameAddress(URL_A), v: stamp(), d: 1, html: '<p data-tick>v3d1</p>' });
	await expect.poll(() => [text(one), text(two)], { timeout: 2_000 }).toEqual(['v3d1', 'v3d1']);
	two.remove();
	await settle();
	document.body.append(two);
	await settle();
	expect(text(one)).toBe('v3d1');
	expect(text(two), 'the put-back does not repaint a value the store moved past').toBe('v3d1');
});

test('a put-back does not repaint a tick the store dropped, when an answer asked before the tick lands after it', async () => {
	const a = frameAddress(URL_A);
	const one = region();
	const two = region();
	const first = { v: stamp(), d: 5 };
	write({ a, ...first, html: '<p data-tick>d5</p>' });
	const base = { id: 'a', module: '', props: {}, url: URL_A };
	await one.applyLive({ ...base, html: '<p data-tick>d5</p>', written: first });
	await two.applyLive({ ...base, html: '<p data-tick>d5</p>', written: first });
	const asked = stamp();
	const mine = { v: stamp(), d: 4 };
	expect(write({ a, ...mine, html: '<p data-tick>d4</p>' }), 'the store drops the tick').toBe(
		false
	);
	await one.applyLive({ ...base, html: '<p data-tick>d4</p>', written: mine });
	await two.applyLive({ ...base, html: '<p data-tick>d4</p>', written: mine });
	write({ a, v: asked, html: '<p data-tick>F</p>' });
	await expect.poll(() => [text(one), text(two)], { timeout: 2_000 }).toEqual(['F', 'F']);
	two.remove();
	await settle();
	document.body.append(two);
	await settle();
	expect(text(one)).toBe('F');
	expect(text(two), 'the store holds F; it dropped d4').toBe('F');
});

test('every static held region at one address shows what the store holds once idle, whether its tick went through the store or not', async () => {
	const a = frameAddress(URL_A);
	const one = region();
	const two = region();
	const first = { v: stamp() };
	write({ a, ...first, html: '<p data-tick>stored</p>' });
	await one.applyLive({
		id: 'a',
		module: '',
		props: {},
		html: '<p data-tick>stored</p>',
		url: URL_A,
		written: first
	});
	await two.applyLive({ id: 'a', module: '', props: {}, html: '<p data-tick>own</p>', url: URL_A });
	await settle();
	const held = new DOMParser().parseFromString(peek(a)?.html ?? '', 'text/html');
	const store = held.querySelector('[data-tick]')?.textContent;
	expect([text(one), text(two)]).toEqual([store, store]);
});

test('a region given a value its first region showed, after the store moved past it, shows the store\u2019s answer', async () => {
	const a = frameAddress(URL_A);
	const one = region();
	const value = { id: 'a', module: '', props: {}, html: '<p data-tick>old</p>', url: URL_A };
	await one.applyLive({ ...value });
	await settle();
	write({ a, v: stamp(), html: '<p data-tick>new</p>' });
	await expect.poll(() => text(one), { timeout: 2_000 }).toBe('new');
	const two = region();
	await two.applyLive({ ...value });
	await settle();
	expect([text(one), text(two)]).toEqual(['new', 'new']);
});

test('a first tick no write judged does not beat newer data in the store', async () => {
	const a = frameAddress(URL_A);
	const one = region();
	const ten = { v: stamp(), d: 10 };
	write({ a, ...ten, html: '<p data-tick>d10</p>' });
	await one.applyLive({
		id: 'a',
		module: '',
		props: {},
		html: '<p data-tick>d10</p>',
		url: URL_A,
		written: ten
	});
	const two = region();
	await two.applyLive({ id: 'a', module: '', props: {}, html: '<p data-tick>d5</p>', url: URL_A });
	await settle();
	expect([text(one), text(two), peek(a)?.d]).toEqual(['d10', 'd10', 10]);
});

test('a first tick no write judged loses to a fetch the page asked before it', async () => {
	const a = frameAddress(URL_A);
	const one = region();
	const first = { v: stamp() };
	write({ a, ...first, html: '<p data-tick>first</p>' });
	await one.applyLive({
		id: 'a',
		module: '',
		props: {},
		html: '<p data-tick>first</p>',
		url: URL_A,
		written: first
	});
	const asked = stamp();
	const two = region();
	await two.applyLive({
		id: 'a',
		module: '',
		props: {},
		html: '<p data-tick>pageload</p>',
		url: URL_A
	});
	write({ a, v: asked, html: '<p data-tick>fetched</p>' });
	await settle();
	expect([text(one), text(two)]).toEqual(['fetched', 'fetched']);
});
