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
