// THE DIFFERENTIAL (src/differ.ts) found it: happy-dom's IntersectionObserver is a stub, so in the
// simulator no `wake: 'visible'` island ever woke by being seen, and the hydration drain waited for a
// viewport snapshot on every turn (`hydrate-drain idle -> waiting`, every look of every run; never in
// Chromium, Firefox or WebKit). A simulated document has a layout of its own (block flow on a
// 1280x720 viewport, src/layout.ts) and an IntersectionObserver that reports from it, at a frame.
import { describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import * as PropertySymbol from 'happy-dom/lib/PropertySymbol.js';
import { Loop } from '../src/loop.ts';
import { rng } from '../src/rng.ts';
import { boxes, install_layout } from '../src/layout.ts';

type Entry = { target: Element; isIntersecting: boolean; boundingClientRect: { height: number } };
type IO = new (
	cb: (entries: Entry[]) => void,
	options?: { rootMargin?: string }
) => { observe(el: Element): void; unobserve(el: Element): void; disconnect(): void };

function page(body: string) {
	const loop = new Loop(rng(1));
	const w = new Window({ url: 'https://app.test/' });
	const layout = install_layout(w as never, loop, 'tab-1#1');
	w.document.write(`<html><head></head><body>${body}</body></html>`);
	const IO = (w as unknown as { IntersectionObserver: IO }).IntersectionObserver;
	const seen: string[] = [];
	const io = new IO((entries) => {
		for (const e of entries) seen.push(`${loop.now} ${e.target.id} ${e.isIntersecting}`);
	});
	const $ = (id: string) => w.document.getElementById(id) as unknown as Element;
	return { loop, w, IO, io, seen, $, layout };
}

describe('a simulated document has a layout, and its IntersectionObserver reports from it', () => {
	it('reports each target it observes at the next frame: one at the top is on screen, one below the fold is not', async () => {
		const { loop, io, seen, $ } = page(
			'<p id="top">top</p><div style="height: 2000px"></div><p id="below">below</p>'
		);
		io.observe($('top'));
		io.observe($('below'));
		expect(seen).toEqual([]);
		await loop.run(100);
		expect(seen).toEqual(['16 top true', '16 below false']);
	});

	it('reports again when the document changes what is on screen, and not when it does not', async () => {
		const { loop, w, io, seen, $ } = page(
			'<p id="top">top</p><div id="tall" style="height: 2000px"></div><p id="below">below</p>'
		);
		io.observe($('top'));
		io.observe($('below'));
		await loop.run(100);
		seen.length = 0;
		w.document.body.appendChild(w.document.createElement('p'));
		await loop.run(100);
		expect(seen).toEqual([]);
		$('tall').remove();
		await loop.run(100);
		expect(seen).toEqual(['208 below true']);
	});

	it('reports nothing while its tab is hidden, as a browser runs no rendering there; what it owes comes at the first frame once shown', async () => {
		const loop = new Loop(rng(1));
		const w = new Window({ url: 'https://app.test/' });
		let hidden = true;
		const frames: number[] = [];
		const layout = install_layout(
			w as never,
			loop,
			'tab-1#1',
			() => hidden,
			() => frames.push(loop.now)
		);
		w.document.write('<html><head></head><body><p id="top">top</p></body></html>');
		const IO = (w as unknown as { IntersectionObserver: IO }).IntersectionObserver;
		const seen: string[] = [];
		const io = new IO((entries) => {
			for (const e of entries) seen.push(`${loop.now} ${e.target.id} ${e.isIntersecting}`);
		});
		io.observe(w.document.getElementById('top') as unknown as Element);
		await loop.run(500);
		expect(seen).toEqual([]);
		expect(frames, 'no frame behind').toEqual([]);
		expect(layout.owes(), 'it owes the frame it waits for').toBe(true);
		hidden = false;
		layout.shown();
		await loop.run(100);
		expect(seen).toEqual(['512 top true']);
		expect(layout.owes(), 'which shown() gave it').toBe(false);
		expect(frames).toEqual([512]);
	});

	it('owes a frame while an observer has a target it never reported or one that moved, and a closed document owes none', async () => {
		const loop = new Loop(rng(1));
		const w = new Window({ url: 'https://app.test/' });
		const layout = install_layout(w as never, loop, 'tab-1#1');
		w.document.write(
			'<html><head></head><body><p id="top">top</p><div id="tall" style="height: 2000px"></div><p id="below">below</p></body></html>'
		);
		expect(layout.owes(), 'no observer').toBe(false);
		const IO = (w as unknown as { IntersectionObserver: IO }).IntersectionObserver;
		const io = new IO(() => {});
		io.observe(w.document.getElementById('top') as unknown as Element);
		expect(layout.owes(), 'a target never reported').toBe(true);
		await loop.run(100);
		expect(layout.owes()).toBe(false);
		io.observe(w.document.getElementById('below') as unknown as Element);
		await loop.run(100);
		expect(layout.owes(), 'one off screen, reported').toBe(false);
		w.document.getElementById('tall')!.remove();
		expect(layout.owes(), 'no frame asked until the change is heard').toBe(false);
		await Promise.resolve();
		expect(layout.owes(), 'one that came on screen').toBe(true);
		await w.happyDOM.close();
		expect(layout.owes(), 'its document closed').toBe(false);
	});

	/** A page whose `below` an adopted constructed sheet moved on screen: no node changed, so the
	 *  host's ear heard nothing, and no frame is asked. */
	const sheet_moved = async () => {
		const p = page(
			'<p id="top">top</p><div id="tall" style="height: 2000px"></div><p id="below">below</p>'
		);
		p.io.observe(p.$('top'));
		p.io.observe(p.$('below'));
		await p.loop.run(100);
		p.seen.length = 0;
		const sheet = new (p.w as unknown as { CSSStyleSheet: typeof CSSStyleSheet }).CSSStyleSheet();
		sheet.replaceSync('#tall { display: none }');
		(p.w.document as unknown as { adoptedStyleSheets: CSSStyleSheet[] }).adoptedStyleSheets = [
			sheet
		];
		expect(
			boxes(p.w.document as unknown as Document).get(p.$('below'))!.y,
			'the case it is for: the layout as it stands moved it on screen'
		).toBeLessThan(720);
		return p;
	};

	it('owes no frame for a layout change no DOM change made (an adopted stylesheet): a frame reports from the layout it kept', async () => {
		const { loop, seen, layout } = await sheet_moved();
		expect(layout.owes()).toBe(false);
		await loop.run(100);
		expect(seen, 'no frame reports it').toEqual([]);
	});

	it('owes no frame for a layout change no DOM change made, while a frame is asked: that frame reports from the layout it kept, not the one as it stands', async () => {
		const { loop, w, io, seen, layout } = await sheet_moved();
		const extra = w.document.createElement('p') as unknown as Element;
		io.observe(extra);
		io.unobserve(extra);
		expect(layout.owes(), 'a frame is asked, and nothing it would report').toBe(false);
		await loop.run(100);
		expect(seen, 'that frame reports nothing').toEqual([]);
	});

	it('a root margin widens the viewport', async () => {
		const { loop, IO, seen, $ } = page(
			'<div style="height: 1000px"></div><p id="near">near</p><div style="height: 2000px"></div><p id="far">far</p>'
		);
		const io = new IO(
			(entries) => {
				for (const e of entries) seen.push(`${e.target.id} ${e.isIntersecting}`);
			},
			{ rootMargin: '600px' }
		);
		io.observe($('near'));
		io.observe($('far'));
		await loop.run(100);
		expect(seen).toEqual(['near true', 'far false']);
	});

	it('an element out of the layout has no box: hidden, display none or contents (what it renders has)', () => {
		const { w } = page(
			'<p id="a" hidden>a</p><div id="b" style="display: none">b</div><span id="c" style="display:contents"><b id="d">d</b></span>'
		);
		const at = boxes(w.document as unknown as Document);
		const box = (id: string) => at.get(w.document.getElementById(id) as unknown as Element);
		expect(box('a')?.h).toBe(0);
		expect(box('b')?.h).toBe(0);
		expect(box('c')).toMatchObject({ w: 0, h: 0 });
		expect(box('d')?.h).toBeGreaterThan(0);
	});

	it('a frame with no observer left keeps the layout it made: the next observer reads it, not an older one', async () => {
		// (the frame cleared `dirty` and only an observer's look stored its boxes: a later observer
		// read the layout from before the change; review of #1140)
		const { loop, w, IO, io, $ } = page(
			'<p id="top">top</p><div id="tall" style="height: 2000px"></div><p id="below">below</p>'
		);
		io.observe($('top'));
		await loop.run(100);
		// the change asks for a frame; the last observer goes before it comes
		w.document.getElementById('tall')!.remove();
		await loop.settle();
		io.disconnect();
		await loop.run(100);
		const later: string[] = [];
		new IO((entries) => {
			for (const e of entries) later.push(`${e.target.id} ${e.isIntersecting}`);
		}).observe($('below'));
		await loop.run(100);
		expect(later).toEqual(['below true']);
	});
});

describe('a layout', () => {
	it('of a large page keeps a bounded number of the stylesheet matches it is done with (seed 274517047: a page of 60,000 elements kept a match for every element and selector, and a worker ran out of memory in one frame)', () => {
		const room = 10_000;
		const rules = 40;
		const items = 2000;
		const { w } = page(
			`<style>${Array.from({ length: rules }, (_, i) => `.c${i} { margin: 1px }`).join('\n')}</style><ul>${Array.from(
				{ length: items },
				(_, i) => `<li class="c${i % rules}">${i}</li>`
			).join('')}</ul>`
		);
		const at = boxes(w.document as unknown as Document, room);
		expect(at.size).toBe(w.document.querySelectorAll('*').length);
		const listed = (w.document as unknown as Record<symbol, unknown[]>)[PropertySymbol.affectsCache]
			.length;
		expect(items * rules).toBeGreaterThan(4 * room);
		expect(listed).toBeLessThanOrEqual(2 * room + rules);
	});

	it('of a large page keeps its stylesheet matches to a few megabytes by default (2 million live matches a document, about 450 MB on /bench-cms/kit, ran a 1.7 GB worker heap out with that page in a tab and a fresh load of it to judge against: #2169, #2170, #2171)', () => {
		const rules = 100;
		const items = 3000;
		const { w } = page(
			`<style>${Array.from({ length: rules }, (_, i) => `.c${i} { margin: 1px }`).join('\n')}</style><ul>${Array.from(
				{ length: items },
				(_, i) => `<li class="c${i % rules}">${i}</li>`
			).join('')}</ul>`
		);
		boxes(w.document as unknown as Document);
		const live = (w.document as unknown as Record<symbol, { result: unknown }[]>)[
			PropertySymbol.affectsCache
		].filter((item) => item.result !== null).length;
		expect(live).toBeLessThan(150_000);
	});

	it('of a page of ordinary size keeps every cache, which the next frame’s layout reuses', () => {
		const { w } = page('<ul><li class="a">a</li><li>b</li></ul>');
		boxes(w.document as unknown as Document);
		const li = w.document.querySelector('li') as unknown as Record<
			symbol,
			{ computedStyle?: { result: unknown } | null; matches: Map<string, unknown> }
		>;
		expect(li[PropertySymbol.cache].computedStyle?.result).toBeTruthy();
	});

	it('of a large page past LAID_ROOM lets go of its elements’ computed styles too (the computed style cache stayed on every element and ran a worker out of memory: #3162)', () => {
		const rules = 100;
		const items = 3000;
		const { w } = page(
			`<style>${Array.from({ length: rules }, (_, i) => `.c${i} { margin: 1px }`).join('\n')}</style><ul>${Array.from(
				{ length: items },
				(_, i) => `<li class="c${i % rules}">${i}</li>`
			).join('')}</ul>`
		);
		boxes(w.document as unknown as Document);
		const li = w.document.querySelectorAll('li')[items - 1] as unknown as Record<
			symbol,
			{ computedStyle?: { result: unknown } | null }
		>;
		expect(li[PropertySymbol.cache].computedStyle).toBeNull();
	});
});
