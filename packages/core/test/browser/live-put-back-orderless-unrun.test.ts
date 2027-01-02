// An orderless tick that arrives while its static held region is out of the page is put back at the
// order it arrived at, not the order of the tick before it (#3174).
import { afterEach, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset, stamp, write } from '../_frames.ts';
import { frameAddress } from '../../src/frame.ts';

type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
		url?: string;
	}): Promise<void>;
};

afterEach(() => {
	document.body.innerHTML = '';
	_reset();
});

const URL_A = '/__ogygia__?id=liveputbackorder&props=W3t9XQ&exp=9999999999&sig=stub';
const text = (el: Element) => el.querySelector('[data-tick]')?.textContent;
const settle = () => new Promise((r) => setTimeout(r, 50));

function region(): LiveRegion {
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev();
	return el;
}

const tick = (html: string) => ({
	id: 'a',
	module: '',
	props: {},
	html,
	url: URL_A
});

test('an orderless tick sent while its region is out of the page paints on put back, not the tick before it', async () => {
	const el = region();
	await el.applyLive(tick('<p data-tick>T1</p>'));
	expect(text(el)).toBe('T1');
	el.remove();
	await settle();
	await el.applyLive(tick('<p data-tick>T2</p>'));
	document.body.append(el);
	await expect
		.poll(() => text(el), {
			timeout: 2_000,
			message: 'the tick that arrived last, which it never painted'
		})
		.toBe('T2');
});

test('a store answer written after an orderless tick beats it on put back', async () => {
	const el = region();
	await el.applyLive(tick('<p data-tick>T1</p>'));
	expect(text(el)).toBe('T1');
	el.remove();
	await settle();
	await el.applyLive(tick('<p data-tick>T2</p>'));
	write({ a: frameAddress(URL_A), v: stamp(), html: '<p data-tick>store</p>' });
	document.body.append(el);
	await expect
		.poll(() => text(el), {
			timeout: 2_000,
			message: 'the store answer written after the tick'
		})
		.toBe('store');
});
