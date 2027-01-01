// A static held region whose last tick never painted (it left while the tick's answer waited on its
// stylesheet), put back after the store let its address go: it shows that tick, not the answer before
// it (#3113).
import { afterEach, expect, test, vi } from 'vitest';
import { clock, observe } from '@ogygia/machine';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset, peek, stamp, write } from '../_frames.ts';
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
	vi.restoreAllMocks();
	document.body.innerHTML = '';
	_reset();
});

const URL_A = '/__ogygia__?id=liveputbackforgot&props=W3t9XQ&exp=9999999999&sig=stub';
const text = (el: Element) => el.querySelector('[data-tick]')?.textContent;
const settle = () => new Promise((r) => setTimeout(r, 50));
const held_sheet = (name: string) =>
	`<link rel="stylesheet" data-ogygia-region-css href="/test/browser/fixtures/gated-sheet.ts?${name}">`;

test('a static held region put back after the store let its address go shows its last tick, which it never painted', async () => {
	const a = frameAddress(URL_A);
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev();
	let paint = 'idle';
	off = observe((name, _from, to) => {
		if (name === 'region-paint') paint = to?.kind ?? 'stopped';
	});
	const tick = (html: string) => {
		const written = { v: stamp() };
		write({ a, ...written, html });
		return el.applyLive({ id: 'a', module: '', props: {}, html, url: URL_A, written });
	};
	await tick('<p data-tick>W1</p>');
	expect(text(el)).toBe('W1');
	void tick(`${held_sheet('putbackforgot')}<p data-tick>W2</p>`);
	await expect.poll(() => paint, { timeout: 2_000 }).toBe('painting');
	el.remove();
	await settle();
	const mono = clock.mono;
	const later = mono() + 61_000;
	vi.spyOn(clock, 'mono').mockImplementation(() => later);
	expect(peek(a), 'the store let the address go').toBeNull();
	document.body.append(el);
	await settle();
	entry_gate('putbackforgot').resolve();
	await expect
		.poll(() => text(el), {
			timeout: 2_000,
			message: 'its last tick was W2, which it never painted'
		})
		.toBe('W2');
});
