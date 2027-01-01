// A BAKED HELD REGION'S FIRST TICK, WHEN THE STORE ALREADY HOLDS ANOTHER ANSWER (#3098). The page was
// served with the region's HTML inside it (`data-og-baked`), and the first tick hands that same HTML
// in. The store wins (#3094): if the address's store holds an answer the value is older than, the
// region shows that answer, as an unbaked region does. The server HTML is the value's own, not the
// store's, so keeping it shows an answer the store has moved past.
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
		version?: number;
		written?: FrameOrder;
	}): Promise<void>;
};

afterEach(() => {
	document.body.innerHTML = '';
	_reset();
});

const URL_A = '/__ogygia__?id=livebaked01&props=W3t9XQ&exp=9999999999&sig=stub';
const SERVER = '<!--[--><p data-tick>server</p><!--]-->';
const text = (el: Element) => el.querySelector('[data-tick]')?.textContent;

function baked(): LiveRegion {
	document.body.innerHTML = `<ogygia-region live="" data-og-baked="">${SERVER}</ogygia-region>`;
	bootDev();
	return document.body.firstElementChild as LiveRegion;
}

test('a baked held region shows the store’s answer on its first tick, when the store moved past the value it was served with', async () => {
	const el = baked();
	const a = frameAddress(URL_A);
	const written = { v: stamp(), d: 1 };
	write({ a, ...written, html: SERVER });
	write({ a, v: stamp(), d: 2, html: '<p data-tick>newer</p>' });
	await el.applyLive({ id: 'a', module: '', props: {}, html: SERVER, url: URL_A, written });
	await expect.poll(() => text(el), { timeout: 2_000 }).toBe('newer');
	write({ a, v: stamp(), d: 3, html: '<p data-tick>newest</p>' });
	await expect.poll(() => text(el), { timeout: 2_000 }).toBe('newest');
});

test('a baked held region whose value never went through the store shows the store’s newer answer on its first tick', async () => {
	const el = baked();
	const a = frameAddress(URL_A);
	write({ a, v: stamp(), d: 2, html: '<p data-tick>newer</p>' });
	await el.applyLive({ id: 'a', module: '', props: {}, html: SERVER, url: URL_A, version: 1 });
	await expect.poll(() => text(el), { timeout: 2_000 }).toBe('newer');
});

test('a baked held region whose value is the store’s answer keeps the server’s nodes on its first tick', async () => {
	const el = baked();
	const node = el.querySelector('[data-tick]');
	const a = frameAddress(URL_A);
	const written = { v: stamp(), d: 1 };
	write({ a, ...written, html: SERVER });
	await el.applyLive({ id: 'a', module: '', props: {}, html: SERVER, url: URL_A, written });
	expect(el.hasAttribute('data-hydrated')).toBe(true);
	expect(el.querySelector('[data-tick]'), 'the server’s nodes, not a repaint').toBe(node);
});

test('a baked held region whose first tick runs after it left says it is live once, when put back', async () => {
	const el = baked();
	let lives = 0;
	el.addEventListener('ogygia:live', () => lives++);
	el.remove();
	await el.applyLive({ id: 'a', module: '', props: {}, html: SERVER, url: URL_A, version: 1 });
	await new Promise((r) => setTimeout(r, 50));
	document.body.append(el);
	await expect.poll(() => el.hasAttribute('data-hydrated'), { timeout: 2_000 }).toBe(true);
	await expect.poll(() => lives, { timeout: 2_000, message: 'one ogygia:live' }).toBe(1);
	await new Promise((r) => setTimeout(r, 50));
	expect(lives, 'exactly one ogygia:live').toBe(1);
});
