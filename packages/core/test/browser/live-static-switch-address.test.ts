// A STATIC HELD REGION SWITCHED TO ANOTHER ADDRESS (#3067). `<Region of={x}>` stays on one element
// while `x` goes from region A to region B: a static tick at a new address. The element must leave
// A's address and listen at B's, so a later refresh of A never morphs A's HTML over B, and B's
// refreshes paint.
import { afterEach, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset, stamp, write } from '../_frames.ts';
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

const URL_A = '/__ogygia__?id=liveswitcha&props=W3t9XQ&exp=9999999999&sig=stub';
const URL_B = '/__ogygia__?id=liveswitchb&props=W3t9XQ&exp=9999999999&sig=stub';
const text = (el: Element) => el.querySelector('[data-tick]')?.textContent;
const settle = () => new Promise((r) => setTimeout(r, 50));

function region(): LiveRegion {
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev();
	return el;
}

test('a held region switched to another address shows only the new address updates', async () => {
	const el = region();
	await el.applyLive({
		id: 'liveswitcha',
		module: '',
		props: {},
		html: '<p data-tick>a0</p>',
		url: URL_A
	});
	expect(text(el)).toBe('a0');
	await el.applyLive({
		id: 'liveswitchb',
		module: '',
		props: {},
		html: '<p data-tick>b0</p>',
		url: URL_B
	});
	expect(text(el)).toBe('b0');
	write({ a: frameAddress(URL_A), v: stamp(), html: '<p data-tick>a1</p>' });
	await settle();
	expect(text(el), 'a refresh of the old address does not paint').toBe('b0');
	write({ a: frameAddress(URL_B), v: stamp(), html: '<p data-tick>b1</p>' });
	await expect.poll(() => text(el), { timeout: 2_000 }).toBe('b1');
});

test('a held region that loses its address stops showing the old address updates', async () => {
	const el = region();
	await el.applyLive({
		id: 'liveswitcha',
		module: '',
		props: {},
		html: '<p data-tick>a0</p>',
		url: URL_A
	});
	await el.applyLive({ id: 'liveswitchn', module: '', props: {}, html: '<p data-tick>none</p>' });
	expect(text(el)).toBe('none');
	write({ a: frameAddress(URL_A), v: stamp(), html: '<p data-tick>a1</p>' });
	await settle();
	expect(text(el)).toBe('none');
});

test('an old address refresh queued before the switch does not paint over the new address', async () => {
	const el = region();
	await el.applyLive({
		id: 'liveswitcha',
		module: '',
		props: {},
		html: '<p data-tick>a0</p>',
		url: URL_A
	});
	const order = { v: stamp() };
	write({ a: frameAddress(URL_B), ...order, html: '<p data-tick>b0</p>' });
	const switched = el.applyLive({
		id: 'liveswitchb',
		module: '',
		props: {},
		html: '<p data-tick>b0</p>',
		url: URL_B,
		written: order
	});
	write({ a: frameAddress(URL_A), v: stamp(), html: '<p data-tick>a1</p>' });
	await switched;
	await settle();
	expect(text(el)).toBe('b0');
});
