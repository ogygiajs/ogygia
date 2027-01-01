// A static held region that leaves the page while a store answer waits on its stylesheet never
// painted that answer, so the answer is not what it shows: put back, it paints it (#3100).
import { afterEach, expect, test } from 'vitest';
import { observe } from '@ogygia/machine';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset, stamp, write } from '../_frames.ts';
import { frameAddress, type FrameOrder } from '../../src/frame.ts';
import { entry_gate } from './fixtures/entry-gates.ts';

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

let off: (() => void) | null = null;

afterEach(() => {
	off?.();
	off = null;
	document.body.innerHTML = '';
	_reset();
});

const URL_A = '/__ogygia__?id=liveleaveready&props=W3t9XQ&exp=9999999999&sig=stub';
const text = (el: Element) => el.querySelector('[data-tick]')?.textContent;
const settle = () => new Promise((r) => setTimeout(r, 50));
const held_sheet = (name: string) =>
	`<link rel="stylesheet" data-ogygia-region-css href="/test/browser/fixtures/gated-sheet.ts?${name}">`;

test('a static held region that leaves while an answer waits on its stylesheet paints that answer once put back', async () => {
	const a = frameAddress(URL_A);
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev();
	let paint = 'idle';
	off = observe((name, _from, to) => {
		if (name === 'region-paint') paint = to?.kind ?? 'stopped';
	});
	const first = { v: stamp() };
	write({ a, ...first, html: '<p data-tick>W1</p>' });
	await el.applyLive({
		id: 'a',
		module: '',
		props: {},
		html: '<p data-tick>W1</p>',
		url: URL_A,
		written: first
	});
	expect(text(el)).toBe('W1');
	write({ a, v: stamp(), html: `${held_sheet('leaveready')}<p data-tick>W2</p>` });
	await expect.poll(() => paint, { timeout: 2_000 }).toBe('painting');
	el.remove();
	await settle();
	document.body.append(el);
	await settle();
	entry_gate('leaveready').resolve();
	await expect
		.poll(() => text(el), { timeout: 2_000, message: 'the store holds W2, which it never painted' })
		.toBe('W2');
});
