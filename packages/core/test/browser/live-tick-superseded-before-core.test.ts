// A static live region's paint waits for its stylesheets in a turn of the region's mailbox; another
// tick's turn can run between the wait settling and the paint resuming. A tick superseded in that gap
// paints nothing (runtime/live-program.ts `morph_live`).
import { afterEach, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../_frames.ts';

/** A sheet that arrives in 300 ms (a module loads once per page). */
const slow_sheet = `<link rel="stylesheet" data-ogygia-region-css href="/test/browser/fixtures/slow-sheet.ts?superseded">`;
const text = (el: Element) => el.querySelector('[data-tick]')?.textContent;
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
	}): Promise<void>;
};

afterEach(() => {
	document.body.innerHTML = '';
	_reset();
});

test('of two ticks sent before the live program loads, only the later one paints, though the earlier one has no stylesheet to wait for', async () => {
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev();
	const seen: string[] = [];
	const mo = new MutationObserver(() => {
		const t = text(el);
		if (t && seen.at(-1) !== t) seen.push(t);
	});
	mo.observe(el, { childList: true, subtree: true, characterData: true });
	try {
		const live = (html: string) =>
			el.applyLive({ id: 'livesuper001', module: '', props: {}, html });
		await Promise.all([live('<p data-tick>A</p>'), live(`${slow_sheet}<p data-tick>B</p>`)]);
		await expect.poll(() => text(el), { timeout: 2_000 }).toBe('B');
		await tick(100);
	} finally {
		mo.disconnect();
	}
	expect(seen, 'the earlier tick never shows').toEqual(['B']);
});
