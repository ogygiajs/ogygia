// A region takes no box of its own (the server writes it `display: contents`): where it lies is read
// from what it renders, by the same walk the viewport watch uses to decide it is on screen.
import { afterEach, expect, it, vi } from 'vitest';
import { drawn_box as box_of } from '../../src/runtime/region-box.ts';
import { REACH } from '../../src/runtime/region-reach.ts';

const drawn_box = (el: Element) => box_of(el, REACH);
import {
	on_screen,
	once_on_screen,
	reset_viewport,
	watch_viewport
} from '../../src/runtime/viewport.ts';

let root: HTMLElement | null = null;
afterEach(() => {
	root?.remove();
	root = null;
	reset_viewport();
});

function region(inner: string): HTMLElement {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: 100px"></div><ogygia-region style="display:contents">${inner}</ogygia-region>`;
	document.body.prepend(root);
	return root.querySelector('ogygia-region')!;
}

it('a box-less region lies where its children draw, around all of them', () => {
	const box = drawn_box(
		region('<div style="height: 40px"></div><p style="height: 60px; margin: 0"></p>')
	);
	expect(box?.top).toBeCloseTo(100, 0);
	expect(box?.bottom).toBeCloseTo(200, 0);
});

it('a box-less region inside a box-less child is read through it', () => {
	const box = drawn_box(
		region('<span style="display:contents"><div style="height: 30px"></div></span>')
	);
	expect(box?.top).toBeCloseTo(100, 0);
	expect(box?.bottom).toBeCloseTo(130, 0);
});

it('a region with nothing that draws has no box', () => {
	expect(drawn_box(region(''))).toBe(null);
	expect(drawn_box(region('<div style="display: none"></div>'))).toBe(null);
});

it('a region with a box of its own is read by it', () => {
	root = document.createElement('div');
	root.innerHTML = '<ogygia-region style="display:block; height: 70px"></ogygia-region>';
	document.body.prepend(root);
	const box = drawn_box(root.firstElementChild!);
	expect((box?.bottom ?? 0) - (box?.top ?? 0)).toBeCloseTo(70, 0);
});

it('the box agrees with the viewport watch: on screen, it crosses the screen; with no box, it is not on screen, unless it is an element with no size yet, which may grow (#2470 review 9)', () => {
	for (const inner of [
		'<div style="height: 40px"></div>',
		'<span style="display:contents"><div style="height: 30px"></div></span>',
		'',
		'<div style="height: 0; width: 0"></div>'
	]) {
		const el = region(`<div style="height: 9000px"></div>${inner}`);
		const box = drawn_box(el);
		expect(on_screen(el), inner).toBe(
			box !== null &&
				box.bottom > 0 &&
				box.top < innerHeight &&
				box.right > 0 &&
				box.left < innerWidth
		);
		root?.remove();
		const near = region(inner);
		const near_box = drawn_box(near);
		expect(on_screen(near), inner).toBe(near_box !== null || inner.includes('height: 0'));
		root?.remove();
	}
});

const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

it('a region that draws only text lies where its text draws (#2470 review 1)', () => {
	const box = drawn_box(region('hello'));
	expect(box).not.toBe(null);
	expect(Math.abs(box!.top - 100), 'its text’s line, give or take the font').toBeLessThan(4);
	expect(box!.bottom - box!.top).toBeGreaterThan(0);
});

it('a region that draws only text, below the fold, is seen once it is scrolled to, and not before (#2470 review 1)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><p><ogygia-region style="display:contents">hello</ogygia-region></p><div style="height: ${innerHeight}px"></div>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await frame();
	await frame();
	expect(fired).toBe(0);
	scrollTo(0, innerHeight * 2.5);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	scrollTo(0, 0);
});

it('an empty region (client-only, nothing rendered on the server), below the fold, wakes once it is scrolled to, not before, and only once (#2722)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><div><ogygia-region style="display:contents"></ogygia-region></div><div style="height: ${innerHeight * 2}px"></div>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await frame();
	await frame();
	expect(fired).toBe(0);
	expect(on_screen(el)).toBe(false);
	scrollTo(0, innerHeight * 2.5);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	scrollTo(0, innerHeight * 4);
	await frame();
	scrollTo(0, innerHeight * 2.5);
	await frame();
	await frame();
	expect(fired).toBe(1);
	scrollTo(0, 0);
});

async function empties_fired(html: string, scroll_to?: number): Promise<number[]> {
	root = document.createElement('div');
	root.innerHTML = html;
	document.body.prepend(root);
	const fired = Array.from(root.querySelectorAll('ogygia-region'), () => 0);
	root
		.querySelectorAll('ogygia-region')
		.forEach((el, i) => once_on_screen(el, '0px', () => fired[i]++));
	await frame();
	await frame();
	await frame();
	if (scroll_to === undefined) return fired;
	scrollTo(0, scroll_to);
	await frame();
	await frame();
	await frame();
	return fired;
}

it('an empty region on screen stays asleep while not rendered or not visible: closed details, a visibility:hidden parent, display:none, a display:none parent, a div in closed details (#2722)', async () => {
	const fired = await empties_fired(
		[
			'<details><summary>s</summary><ogygia-region style="display:contents"></ogygia-region></details>',
			'<div style="visibility:hidden"><ogygia-region style="display:contents"></ogygia-region></div>',
			'<div><ogygia-region style="display:none"></ogygia-region></div>',
			'<div style="display:none"><ogygia-region style="display:contents"></ogygia-region></div>',
			'<details><summary>s</summary><div><ogygia-region style="display:contents"></ogygia-region></div></details>'
		].join('')
	);
	expect(fired).toEqual([0, 0, 0, 0, 0]);
	scrollTo(0, 0);
});

it('two empty regions straight in a tall page wrapper, one at the top and one five screens down: only the top one wakes on load, the other once scrolled to (#2722)', async () => {
	const html = `<main><ogygia-region style="display:contents"></ogygia-region><div style="height: ${innerHeight * 5}px"></div><ogygia-region style="display:contents"></ogygia-region><div style="height: ${innerHeight}px"></div></main>`;
	expect(await empties_fired(html)).toEqual([1, 0]);
	root?.remove();
	reset_viewport();
	const after = await empties_fired(html, innerHeight * 4.5);
	await expect.poll(() => after, { timeout: 2_000 }).toEqual([1, 1]);
	scrollTo(0, 0);
});

const frames = async (n: number) => {
	for (let i = 0; i < n; i++) await frame();
};

it('an empty region in a tall gap between two lines wakes when a jump lands in the gap (#2722)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 2}px"></div><p>a</p><ogygia-region style="display:contents"></ogygia-region><p style="margin-top: 300vh">b</p>`;
	document.body.prepend(root);
	let fired = 0;
	once_on_screen(root.querySelector('ogygia-region')!, '0px', () => fired++);
	await frames(4);
	expect(fired).toBe(0);
	scrollTo(0, root.querySelector('p')!.getBoundingClientRect().bottom + scrollY + innerHeight);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	scrollTo(0, 0);
});

it('an empty region whose next box starts at its spot stays asleep when a jump lands inside that box, and wakes once scrolled to its spot (#2722)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 2}px"></div><p>a</p><ogygia-region style="display:contents"></ogygia-region><div style="padding-top: 300vh"></div><p>b</p>`;
	document.body.prepend(root);
	let fired = 0;
	once_on_screen(root.querySelector('ogygia-region')!, '0px', () => fired++);
	const a = root.querySelector('p')!.getBoundingClientRect().bottom + scrollY;
	scrollTo(0, a + innerHeight);
	await frames(4);
	expect(fired).toBe(0);
	scrollTo(0, a - innerHeight / 2);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	scrollTo(0, 0);
});

it('an empty region in a scroller wakes when the scroller jumps to it, and not while the scroller hides it (#2722)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div data-scroller style="height: 200px; overflow: auto"><div style="height: 600px"></div><p>a</p><ogygia-region style="display:contents"></ogygia-region><p style="margin-top: 900px">b</p></div><div style="height: ${innerHeight * 2}px"></div>`;
	document.body.prepend(root);
	let fired = 0;
	once_on_screen(root.querySelector('ogygia-region')!, '0px', () => fired++);
	await frames(4);
	expect(fired).toBe(0);
	const scroller = root.querySelector<HTMLElement>('[data-scroller]')!;
	scroller.scrollTop = 900;
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
});

it('an empty region last on the page, three screens down, stays asleep on load and wakes once scrolled to (#2722)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><ogygia-region style="display:contents"></ogygia-region>`;
	document.body.append(root);
	let fired = 0;
	once_on_screen(root.querySelector('ogygia-region')!, '0px', () => fired++);
	await frames(4);
	expect(fired).toBe(0);
	scrollTo(0, document.documentElement.scrollHeight);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	scrollTo(0, 0);
});

it('an empty region the app moves from below the screen into a box on it, with no scroll, wakes (#2722)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div data-b><p>b</p></div><div style="height: ${innerHeight * 3}px"></div><div><p>a</p><ogygia-region style="display:contents"></ogygia-region></div><div style="height: ${innerHeight}px"></div>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await frames(4);
	expect(fired).toBe(0);
	root.querySelector('[data-b]')!.append(el);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
});

it("a run of empty regions side by side reads each sibling's box once per settle (#2722)", async () => {
	root = document.createElement('div');
	root.innerHTML = `<p>a</p>${'<ogygia-region style="display:contents"></ogygia-region>'.repeat(60)}<div style="height: ${innerHeight * 3}px"></div><p>b</p>`;
	document.body.prepend(root);
	const [a, b] = root.querySelectorAll('p');
	const read = Object.getOwnPropertyDescriptor(Element.prototype, 'getBoundingClientRect')!
		.value as () => DOMRect;
	let reads = 0;
	for (const p of [a, b])
		p.getBoundingClientRect = function (this: Element) {
			reads++;
			return read.call(this);
		};
	const stops = Array.from(root.querySelectorAll('ogygia-region'), (el) =>
		watch_viewport(el, '0px', () => {})
	);
	await frames(4);
	reads = 0;
	window.dispatchEvent(new Event('resize'));
	await frames(2);
	for (const stop of stops) stop();
	expect(reads).toBeGreaterThan(0);
	expect(reads).toBeLessThanOrEqual(4);
});

async function seen_after_move(wrap: string, moved: string): Promise<void> {
	root = document.createElement('div');
	root.innerHTML = `<p data-top style="margin: 0"></p><div style="height: ${innerHeight * 3}px"></div><div style="height: 40px">${wrap}<ogygia-region style="display:contents">hello</ogygia-region>${wrap ? '</span>' : ''}</div>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await frame();
	await frame();
	expect(fired).toBe(0);
	root.querySelector('[data-top]')!.append(root.querySelector(moved)!);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
}

it('a region that draws only text, when the app moves it from a box below the screen into one on it, is seen on screen (#2472)', () =>
	seen_after_move('', 'ogygia-region'));

it('a region that draws only text, when the app moves a box-less wrapper around it from a box below the screen into one on it, is seen on screen (#2472)', () =>
	seen_after_move('<span data-wrap style="display:contents">', '[data-wrap]'));

async function seen_after_restyle(
	wrap_attrs: string,
	restyle: (wrap: HTMLElement, root: HTMLElement) => void
): Promise<void> {
	root = document.createElement('div');
	root.innerHTML = `<style>.boxless { display: contents } .pinned { display: block; position: fixed; top: 0 } [data-state=open].boxless, .pinned-above .boxless, .pin-zz .boxless { display: block; position: fixed; top: 0 }</style><div style="height: ${innerHeight * 3}px"></div><div class="pin-zz" data-pin style="height: 10px"></div><div data-holder-parent><div style="height: 40px"><span data-wrap ${wrap_attrs}><ogygia-region style="display:contents">hello</ogygia-region></span></div></div>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await new Promise((done) => setTimeout(done, 300));
	await frame();
	expect(fired).toBe(0);
	restyle(root.querySelector<HTMLElement>('[data-wrap]')!, root);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
}

it('a region that draws only text, when the app restyles a box-less wrapper around it to draw on screen, is seen on screen (#2476)', () =>
	seen_after_restyle('style="display:contents"', (wrap) => {
		wrap.style.cssText = 'display: block; position: fixed; top: 0';
	}));

it('a region that draws only text, when the app gives a box-less wrapper around it a class that draws it on screen, is seen on screen (#2476)', () =>
	seen_after_restyle('class="boxless"', (wrap) => {
		wrap.className = 'pinned';
	}));

it('a region that draws only text, when the app sets an attribute a selector draws a box-less wrapper around it on screen by, is seen on screen (#2476)', () =>
	seen_after_restyle('class="boxless" data-state="closed"', (wrap) => {
		wrap.dataset.state = 'open';
	}));

it('a region that draws only text, when the app moves its holder under an element whose class draws a box-less wrapper around it on screen, is seen on screen (#2476)', () =>
	seen_after_restyle('class="boxless"', (_wrap, root) => {
		root.querySelector('[data-pin]')!.append(root.querySelector('[data-holder-parent]')!);
	}));

it('a region that draws only text, whose holder the app moves into a plain element below the screen, is seen on screen once that element gets a class that draws a box-less wrapper around it there (#2476 review 4)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<style>.boxless { display: contents } .pin-zz .boxless { display: block; position: fixed; top: 0 }</style><div style="height: ${innerHeight * 3}px"></div><div data-plain></div><div data-holder-parent><div style="height: 40px"><span data-wrap class="boxless"><ogygia-region style="display:contents">hello</ogygia-region></span></div></div>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await new Promise((done) => setTimeout(done, 300));
	await frame();
	expect(fired).toBe(0);
	const plain = root.querySelector('[data-plain]')!;
	plain.append(root.querySelector('[data-holder-parent]')!);
	await new Promise((done) => setTimeout(done, 300));
	await frame();
	expect(fired).toBe(0);
	plain.classList.add('pin-zz');
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
});

it('a region that draws only text, when the app gives the body a class that draws a box-less wrapper around it on screen, is seen on screen (#2476)', async () => {
	try {
		await seen_after_restyle('class="boxless"', () => document.body.classList.add('pinned-above'));
	} finally {
		document.body.classList.remove('pinned-above');
	}
});

/** Counts the layout reads made from now on (an element's box, a text range's boxes). */
function count_reads(): { readonly n: number; stop: () => void } {
	const spies = [
		vi.spyOn(Element.prototype, 'getBoundingClientRect'),
		vi.spyOn(Element.prototype, 'getClientRects'),
		vi.spyOn(Range.prototype, 'getBoundingClientRect'),
		vi.spyOn(Range.prototype, 'getClientRects')
	];
	return {
		get n() {
			return spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
		},
		stop: () => {
			for (const spy of spies) spy.mockRestore();
		}
	};
}

it('text-only regions read no layout when a script writes a style on the page that leaves every one of them box-less in the same box, once or many times in a frame (#2476)', async () => {
	root = document.createElement('div');
	const one =
		'<p style="margin: 0"><span style="display:contents"><ogygia-region style="display:contents">hello</ogygia-region></span></p>';
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div>${one.repeat(20)}`;
	document.body.prepend(root);
	const stops = [...root.querySelectorAll('ogygia-region')].map((el) =>
		watch_viewport(el, '0px', () => {})
	);
	const html = document.documentElement;
	try {
		await new Promise((done) => setTimeout(done, 300));
		await frame();
		const reads = count_reads();
		html.style.setProperty('--scroll', '1');
		await frame();
		for (let i = 2; i < 7; i++) {
			html.style.setProperty('--scroll', String(i));
			await Promise.resolve();
		}
		await frame();
		await frame();
		const n = reads.n;
		reads.stop();
		expect(n).toBe(0);
	} finally {
		html.style.removeProperty('--scroll');
		for (const stop of stops) stop();
	}
});

it('text-only regions read no layout on each of many writes in a frame that give a wrapper around them a box, only at the frame (#2476)', async () => {
	root = document.createElement('div');
	const one =
		'<p style="margin: 0"><span class="w" style="display:contents"><ogygia-region style="display:contents">hello</ogygia-region></span></p>';
	root.innerHTML = `<style>.boxed .w { display: inline !important }</style><div style="height: ${innerHeight * 3}px"></div>${one.repeat(20)}`;
	document.body.prepend(root);
	const stops = [...root.querySelectorAll('ogygia-region')].map((el) =>
		watch_viewport(el, '0px', () => {})
	);
	const html = document.documentElement;
	try {
		await new Promise((done) => setTimeout(done, 300));
		await frame();
		let reads = count_reads();
		html.classList.add('boxed');
		await frame();
		const once = reads.n;
		reads.stop();
		html.classList.remove('boxed');
		await frame();
		await frame();
		reads = count_reads();
		for (let i = 0; i < 5; i++) {
			html.classList.toggle('boxed');
			await Promise.resolve();
		}
		const before_frame = reads.n;
		reads.stop();
		expect(once).toBeGreaterThan(0);
		expect(before_frame).toBe(0);
	} finally {
		html.classList.remove('boxed');
		for (const stop of stops) stop();
	}
});

/** Every change to the style attribute of `el` from now on. */
function style_writes(el: Element): MutationRecord[] {
	const seen: MutationRecord[] = [];
	new MutationObserver((r) => seen.push(...r)).observe(el, {
		attributes: true,
		attributeFilter: ['style']
	});
	return seen;
}

for (const [shell, open, close] of [
	['a fixed-height wrapper', '<div style="height: 500vh">', '</div>'],
	[
		'a min-height layout shell',
		'<div style="min-height: 500vh; display: grid; align-content: start">',
		'</div>'
	],
	['a scroll container', '<div style="height: 50vh; overflow: auto">', '</div>']
] as const)
	it(`a region that draws only text, out of sight in ${shell}, is seen by the time what is above it shrinks, with no scroll and no change of page size, and its style is never written (#2470 review 4)`, async () => {
		root = document.createElement('div');
		root.innerHTML = `${open}<div data-above style="height: ${innerHeight * 3}px"></div><ogygia-region style="display:contents">hello</ogygia-region>${close}`;
		document.body.prepend(root);
		const el = root.querySelector('ogygia-region')!;
		const writes = style_writes(el);
		let fired = 0;
		once_on_screen(el, '0px', () => fired++);
		await frame();
		await frame();
		root.querySelector<HTMLElement>('[data-above]')!.style.height = '10px';
		await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
		await Promise.resolve();
		expect(writes).toEqual([]);
	});

it('a region that draws only text, watched by two trackers (two margins), keeps its own style attribute untouched, while watched and after (#2470 review 4)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><p><ogygia-region style="display:contents">hello</ogygia-region></p>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	const writes = style_writes(el);
	const stops = [watch_viewport(el, '0px', () => {}), watch_viewport(el, '200px', () => {})];
	await frame();
	await frame();
	await frame();
	stops.reverse().forEach((stop) => stop());
	await frame();
	expect(writes).toEqual([]);
	expect(el.getAttribute('style')).toBe('display:contents');
});

for (const [how, clip] of [
	['visible both ways', ''],
	['visible down only (clipped across)', 'overflow-x: clip;']
] as const)
	it(`a region that draws only text, whose text spills out of a short box above the screen onto it, is seen, when the box is ${how} (#2470 review 5)`, async () => {
		root = document.createElement('div');
		root.innerHTML = `<div style="height: ${innerHeight}px"></div><div style="height: 10px; width: 1px; ${clip} line-height: ${innerHeight}px"><ogygia-region style="display:contents">a b c</ogygia-region></div><div style="height: ${innerHeight * 4}px"></div>`;
		document.body.prepend(root);
		scrollTo(0, innerHeight * 2);
		const el = root.querySelector('ogygia-region')!;
		const range = document.createRange();
		range.selectNodeContents(el);
		const text = range.getBoundingClientRect();
		expect(text.bottom > 0 && text.top < innerHeight, 'its text is on screen').toBe(true);
		let fired = 0;
		once_on_screen(el, '0px', () => fired++);
		await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
		expect(on_screen(el)).toBe(true);
		scrollTo(0, 0);
	});

it('a region with text on screen and an element far below it is seen, by the watch, by a one-off read and by the scroll hold’s box (#2470 review 5)', async () => {
	const el = region(
		`Some intro text<div style="margin-top: ${innerHeight * 3}px; height: 10px"></div>`
	);
	expect(on_screen(el)).toBe(true);
	const box = drawn_box(el);
	expect(box !== null && box.top < innerHeight).toBe(true);
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
});

it('a region that draws only text at the top of a shadow root is seen, by the watch and by a one-off read (#2470 review 5)', async () => {
	root = document.createElement('div');
	document.body.prepend(root);
	const shadow = root.attachShadow({ mode: 'open' });
	shadow.innerHTML = '<ogygia-region style="display:contents">hello</ogygia-region>';
	const el = shadow.querySelector('ogygia-region')!;
	expect(on_screen(el)).toBe(true);
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
});

it('a region that draws only text, on screen, is on screen to a one-off read too, with nothing watching it (#2470 review 2)', () => {
	expect(on_screen(region('hello'))).toBe(true);
	root!.remove();
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><p><ogygia-region style="display:contents">hello</ogygia-region></p>`;
	document.body.prepend(root);
	expect(on_screen(root.querySelector('ogygia-region')!)).toBe(false);
});

for (const [where, html] of [
	[
		'a block',
		'<div><ogygia-region style="display:contents"> hello <span style="display: contents">there </span></ogygia-region></div>'
	],
	[
		'a block, between words',
		'<div>before <ogygia-region style="display:contents">hello</ogygia-region> after</div>'
	],
	[
		'a flex row with a gap, two regions side by side',
		'<div style="display: flex; gap: 40px"><ogygia-region style="display:contents">one</ogygia-region><ogygia-region style="display:contents">two</ogygia-region><b>x</b></div>'
	],
	[
		'a flex row, inside a box-less span next to other text',
		'<div style="display: flex; gap: 36px"><b>x</b><span style="display: contents">before <ogygia-region style="display:contents">hello</ogygia-region></span><b>y</b></div>'
	],
	[
		'a grid',
		'<div style="display: grid; grid-template-columns: 50px 1fr"><b>x</b><ogygia-region style="display:contents">hello</ogygia-region></div>'
	]
] as const)
	it(`watching a region that draws only text moves nothing on the page and writes no style, in ${where} (#2470 review 4)`, async () => {
		root = document.createElement('div');
		root.innerHTML = html;
		document.body.prepend(root);
		const regions = [...root.querySelectorAll('ogygia-region')];
		const laid = () =>
			[
				...root!.querySelectorAll('*'),
				...regions.map((el) => {
					const range = document.createRange();
					range.selectNodeContents(el);
					return range;
				})
			].map((n) => {
				const r = n.getBoundingClientRect();
				return [r.top, r.left, r.width, r.height].map((v) => v.toFixed(2)).join(' ');
			});
		const before = laid();
		const writes = regions.map(style_writes);
		const stops = regions.map((el) => watch_viewport(el, '0px', () => {}));
		await frame();
		await frame();
		await frame();
		expect(laid()).toEqual(before);
		stops.forEach((stop) => stop());
		await Promise.resolve();
		expect(writes.flat()).toEqual([]);
	});

const R = (inner: string) => `<ogygia-region style="display:contents">${inner}</ogygia-region>`;
const nest = (n: number, inner: string): string => (n === 0 ? inner : R(nest(n - 1, inner)));

for (const [what, inner] of [
	['four regions deep, a box', nest(3, '<div style="height: 50px">x</div>')],
	['five regions deep, text', nest(4, 'hello')],
	[
		'seventeen hidden elements, then a box',
		`${'<div style="display: none">h</div>'.repeat(17)}<div style="height: 50px">x</div>`
	],
	[
		'seventeen empty box-less elements, then one with text',
		`${'<span style="display: contents"></span>'.repeat(17)}<span style="display: contents">hello</span>`
	]
] as const)
	it(`a region that holds, ${what}, on screen, is seen by the watch, by a one-off read and by the scroll hold’s box: what the walk can’t reach is not off screen (#2470 review 6)`, async () => {
		const el = region(inner);
		expect(on_screen(el), 'a one-off read').toBe(true);
		const box = drawn_box(el);
		expect(box !== null && box.top < innerHeight, 'the box').toBe(true);
		let fired = 0;
		once_on_screen(el, '0px', () => fired++);
		await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	});

it('a region that draws only text, spilling up out of a short box just below the screen onto it, is seen (#2470 review 7)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight + 20}px"></div><div style="height: 20px; display: flex; flex-direction: column; justify-content: flex-end"><ogygia-region style="display:contents">${'word '.repeat(4000)}</ogygia-region></div><div style="height: ${innerHeight * 2}px"></div>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	const range = document.createRange();
	range.selectNodeContents(el);
	const text = range.getBoundingClientRect();
	expect(text.top < 0 && text.bottom > innerHeight, 'its text covers the screen').toBe(true);
	expect(on_screen(el), 'a one-off read').toBe(true);
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
});

const FIXED = '<div style="position: fixed; top: 0; left: 0; width: 50px; height: 50px"></div>';
const covers = (box: ReturnType<typeof drawn_box>): boolean =>
	box !== null &&
	((box as { past?: boolean }).past === true || (box.top < innerHeight && box.bottom > 0));

async function seen_past_walk(html: string, y: number): Promise<void> {
	root = document.createElement('div');
	root.innerHTML = html;
	document.body.prepend(root);
	scrollTo(0, y);
	const el = root.querySelector('ogygia-region')!;
	expect(on_screen(el), 'a one-off read').toBe(true);
	expect(covers(drawn_box(el)), 'the scroll hold’s box').toBe(true);
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	try {
		await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	} finally {
		scrollTo(0, 0);
	}
}

const below = (inner: string) =>
	`<div style="height: ${innerHeight * 2}px"></div>${inner}<div style="height: ${innerHeight}px"></div>`;

it('a region holding a tall box five regions deep, overflowing a short box scrolled above the screen, is seen (#2470 review 8)', () =>
	seen_past_walk(
		`<div style="height: 10px">${nest(5, '<div style="height: 3000px"></div>')}</div>`,
		500
	));

it('a region holding text and a fixed box five regions deep, in a short box below the screen, is seen (#2470 review 8)', () =>
	seen_past_walk(below(`<div style="height: 30px">${R(`hi${nest(4, FIXED)}`)}</div>`), 0));

it('a region holding seventeen empty box-less elements then a fixed box, in a clipping box below the screen, is seen (#2470 review 8)', () =>
	seen_past_walk(
		below(
			`<div style="height: 10px; overflow: hidden">${R(`${'<span style="display: contents"></span>'.repeat(17)}${FIXED}`)}</div>`
		),
		0
	));

it('a region holding more elements than one walk reads, then a fixed box, in a clipping box below the screen, is seen (#2470 review 9)', () =>
	seen_past_walk(
		below(
			`<div style="height: 10px; overflow: hidden">${R(`${'<span style="display: contents"></span>'.repeat(REACH.budget)}${FIXED}`)}</div>`
		),
		0
	));

it('a region holding a fixed box five regions deep, in a clipping box below the screen, is seen (#2470 review 8)', () =>
	seen_past_walk(below(`<div style="height: 10px; overflow: hidden">${nest(5, FIXED)}</div>`), 0));

const IMAGE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"></svg>')}`;

async function wakes_when_it_grows(inner: string, grow: (el: Element) => void): Promise<void> {
	const el = region(inner);
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await frame();
	await frame();
	grow(el);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
}

it('a region on screen whose only piece is an image with no size until it loads wakes, by the time it loads (#2470 review 9)', () =>
	wakes_when_it_grows('<img alt="">', (el) => el.querySelector('img')!.setAttribute('src', IMAGE)));

it('a region on screen whose only piece is an empty element CSS sizes later wakes, by the time it grows (#2470 review 9)', () =>
	wakes_when_it_grows('<div style="width: 0; height: 0"></div>', (el) =>
		el.querySelector('div')!.setAttribute('style', 'width: 50px; height: 50px')
	));

async function asleep_below_until_scrolled(inner: string): Promise<void> {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: 5000px"></div>${R(inner)}<div style="height: ${innerHeight}px"></div>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	expect(on_screen(el), 'a one-off read').toBe(false);
	const box = drawn_box(el);
	expect(box !== null && !box.past && box.top > innerHeight, 'the scroll hold’s box').toBe(true);
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await frame();
	await frame();
	expect(fired, 'asleep below the screen').toBe(0);
	scrollTo(0, 5000);
	try {
		await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	} finally {
		scrollTo(0, 0);
	}
}

const SHALLOW = '<form><input name="a" /><input name="b" /></form>';

it('a region holding a button and a closed dialog holding only elements the walk reads, below the screen, stays asleep until it is scrolled to (#2470 review 9)', () =>
	asleep_below_until_scrolled(`<button>open</button><dialog>${SHALLOW}</dialog>`));

it('a region holding a button and a hidden panel holding only elements the walk reads, below the screen, stays asleep until it is scrolled to (#2470 review 9)', () =>
	asleep_below_until_scrolled(`<button>open</button><div hidden>${SHALLOW}</div>`));

it('a region holding twenty cards at its top level, below the screen, stays asleep until it is scrolled to (#2470 review 9)', () =>
	asleep_below_until_scrolled('<div style="height: 40px">card</div>'.repeat(20)));

const SHOWN = `<style>.p { display: none } .open .p { display: contents } .q { display: none } .open .q { display: block; height: 0 } .t { display: none } .open .t { display: block } .open .v { display: none } .g::before { content: 'hello world' } .e::before { content: '' } .open .w, .w.c { display: contents }</style>`;

const ITEMS = (n: number) => '<p style="margin: 0; height: 50px">item</p>'.repeat(n);

/** Show a region's hidden content only once the tracker has decided while it is hidden: it said
 *  the region is unseen, or it woke it. */
async function wakes_when_shown(
	html: string,
	{
		asleep,
		y = 0,
		hidden,
		setup
	}: {
		asleep: boolean;
		y?: number;
		hidden?: (root: Element) => void;
		setup?: (root: Element) => void;
	}
): Promise<void> {
	root = document.createElement('div');
	root.innerHTML = `${SHOWN}${html}`;
	document.body.prepend(root);
	setup?.(root);
	scrollTo(0, y);
	const el = root.querySelector('ogygia-region')!;
	let fired = 0;
	let unseen = 0;
	once_on_screen(
		el,
		'0px',
		() => fired++,
		() => unseen++
	);
	await expect.poll(() => fired + unseen, { timeout: 2_000 }).toBeGreaterThan(0);
	await frame();
	if (asleep) {
		expect(fired, 'asleep while hidden').toBe(0);
		expect(on_screen(el), 'a one-off read while hidden').toBe(false);
	}
	if (hidden) {
		hidden(root);
		await frame();
	}
	root.classList.add('open');
	try {
		await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
		expect(on_screen(el), 'a one-off read once shown').toBe(true);
	} finally {
		scrollTo(0, 0);
	}
}

it('a region on screen whose hidden piece is shown as display: contents by a class outside the region wakes (#2470 review 10)', () =>
	wakes_when_shown(R('<div class="p"><div style="height: 50px"></div></div>'), { asleep: true }));

it('a region below the screen whose hidden piece is shown with no height, holding a fixed box on screen, wakes (#2470 review 10)', () =>
	wakes_when_shown(below(R(`<div class="q">${FIXED}</div>`)), { asleep: true }));

it('a region on screen whose hidden piece, inside a display: contents span, is shown as display: contents wakes (#2470 review 10)', () =>
	wakes_when_shown(
		R(
			'<span style="display: contents"><div class="p"><div style="height: 50px"></div></div></span>'
		),
		{ asleep: true }
	));

it('a region on screen whose hidden piece holds more elements than one walk reads wakes by the time it is shown (#2470 review 10)', () =>
	wakes_when_shown(R(`<div class="p">${ITEMS(REACH.budget + 72)}</div>`), { asleep: false }));

it('a region on screen whose hidden piece holds a box nested deeper than the walk reads wakes by the time it is shown (#2470 review 11)', () =>
	wakes_when_shown(
		R(
			'<div class="p"><span style="display: contents"><span style="display: contents"><div style="height: 50px">x</div></span></span></div>'
		),
		{ asleep: false }
	));

it('a region whose hidden piece holds more items than the walk reads, scrolled so that only items past the walk are on screen once shown, wakes by the time it is shown (#2470 review 11)', async () => {
	document.documentElement.style.overflowAnchor = 'none';
	try {
		await wakes_when_shown(
			`${R(`<div class="p">${ITEMS(200)}</div>`)}<div style="height: 20000px"></div>`,
			{ asleep: false, y: 7000 }
		);
	} finally {
		document.documentElement.style.overflowAnchor = '';
	}
});

it('a region that draws only text, inside a hidden tab panel outside the region, stays asleep while the panel is hidden and wakes when it is shown (#2470 review 11)', () =>
	wakes_when_shown(`<div class="t"><p>${R('hello')}</p></div>`, { asleep: true }));

it('a region on screen whose hidden piece holds only text wakes by the time the piece is shown as display: contents (#2470 review 12)', () =>
	wakes_when_shown(R('<div class="p">hello</div>'), { asleep: false }));

it('a region on screen whose hidden piece holds only a display: contents span of text wakes by the time the piece is shown (#2470 review 12)', () =>
	wakes_when_shown(R('<div class="p"><span style="display: contents">hello</span></div>'), {
		asleep: false
	}));

it('a region on screen whose empty hidden piece gets text while hidden wakes by the time the piece is shown (#2470 review 12)', () =>
	wakes_when_shown(R('<div class="p"></div>'), {
		asleep: true,
		hidden: (root) => {
			root.querySelector('.p')!.textContent = 'hello';
		}
	}));

for (const [what, inner] of [
	['text and a box far below it', 'hello world<div style="margin-top: 300vh; height: 10px"></div>'],
	[
		'text in a display: contents span and a box far below it',
		'<span style="display: contents">hello world</span><div style="margin-top: 300vh; height: 10px"></div>'
	],
	[
		'text and an absolute box above the page',
		'hello world<div style="position: absolute; top: -500px; width: 10px; height: 10px"></div>'
	],
	[
		'text and a fixed box above the screen',
		'hello world<div style="position: fixed; top: -100px; width: 10px; height: 10px"></div>'
	],
	['text and a box the same class hides', 'hello world<div class="v" style="height: 10px"></div>']
] as const)
	it(`a region on screen whose hidden piece holds ${what} wakes by the time the piece is shown as display: contents (#2470 review 13)`, () =>
		wakes_when_shown(R(`<div class="p">${inner}</div>`), { asleep: false }));

it('a region on screen whose hidden piece holds only a space, which becomes text while hidden, wakes by the time the piece is shown (#2470 review 13)', () =>
	wakes_when_shown(R('<div class="p"> </div>'), {
		asleep: true,
		hidden: (root) => {
			(root.querySelector('.p')!.firstChild as Text).data = 'hello';
		}
	}));

const HOST = '<style>:host { display: contents }</style>';

/** Give every `<x-c>` under `at` an open shadow root holding `inner`, its host taking no box. */
const shadows = (inner: string) => (at: Element) => {
	for (const host of at.querySelectorAll('x-c'))
		host.attachShadow({ mode: 'open' }).innerHTML = `${HOST}${inner}`;
};

async function seen_on_screen(html: string, setup?: (root: Element) => void): Promise<void> {
	root = document.createElement('div');
	root.innerHTML = `${SHOWN}${html}`;
	document.body.prepend(root);
	setup?.(root);
	const el = root.querySelector('ogygia-region')!;
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	expect(on_screen(el), 'a one-off read').toBe(true);
	reset_viewport();
	expect(on_screen(el), 'a one-off read, with nothing watching').toBe(true);
	expect(covers(drawn_box(el)), 'the scroll hold’s box').toBe(true);
}

it('a region on screen holding a box-less web component whose shadow root holds a box is seen (#2470 review 14)', () =>
	seen_on_screen(R('<x-c></x-c>'), shadows('<div style="height: 50px">card</div>')));

it('a region on screen holding a box-less web component whose shadow root holds only text is seen (#2470 review 14)', () =>
	seen_on_screen(R('<x-c></x-c>'), shadows('hello world')));

it('a region on screen holding a box-less element that draws only generated content is seen (#2470 review 14)', () =>
	seen_on_screen(R('<span class="g" style="display: contents"></span>')));

it('a region on screen that draws only its own generated content is seen (#2470 review 14)', () =>
	seen_on_screen('<ogygia-region class="g" style="display:contents"></ogygia-region>'));

it('a region on screen whose hidden piece draws only generated content wakes by the time the piece is shown (#2470 review 14)', () =>
	wakes_when_shown(R('<div class="p g"></div>'), { asleep: false }));

it('a region on screen whose hidden piece holds a box-less web component with a box in its shadow root wakes by the time the piece is shown (#2470 review 14)', () =>
	wakes_when_shown(R('<div class="p"><x-c></x-c></div>'), {
		asleep: false,
		setup: shadows('<div style="height: 50px">card</div>')
	}));

const CARD = '<div style="height: 50px">card</div>';

/** A region below the screen: once the tracker has given its first answer, `later` runs, and the
 *  region is scrolled to. */
async function wakes_by_scroll(
	inner: string,
	{
		setup,
		later,
		asleep
	}: {
		setup?: (root: Element) => void;
		later?: (root: Element) => void | Promise<void>;
		asleep: boolean;
	}
): Promise<number> {
	root = document.createElement('div');
	document.body.prepend(root);
	root.setHTMLUnsafe(`${SHOWN}${below(R(inner))}`);
	setup?.(root);
	const el = root.querySelector('ogygia-region')!;
	let fired = 0;
	let unseen = 0;
	once_on_screen(
		el,
		'0px',
		() => fired++,
		() => unseen++
	);
	await expect.poll(() => fired + unseen, { timeout: 2_000 }).toBeGreaterThan(0);
	if (asleep) expect(fired, 'asleep below the screen').toBe(0);
	await later?.(root);
	await frame();
	scrollTo(0, innerHeight * 2);
	try {
		await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	} finally {
		scrollTo(0, 0);
	}
	return fired;
}

const closed = (inner: string) => (at: Element) => {
	for (const host of at.querySelectorAll('x-k'))
		host.attachShadow({ mode: 'closed' }).innerHTML = `${HOST}${inner}`;
};

it('a region below the screen holding a box-less web component with a closed shadow root and a space inside wakes by the time it is scrolled to (#2470 review 15)', () =>
	wakes_by_scroll('<x-k> </x-k>', { setup: closed(CARD), asleep: false }));

it('a region below the screen holding a web component defined after the watch starts, whose shadow root holds a box, wakes by the time it is scrolled to (#2470 review 15)', () =>
	wakes_by_scroll('<x-late-a></x-late-a>', {
		asleep: false,
		later: () => {
			customElements.define(
				'x-late-a',
				class extends HTMLElement {
					constructor() {
						super();
						this.attachShadow({ mode: 'open' }).innerHTML = `${HOST}${CARD}`;
					}
				}
			);
		}
	}));

it('a region below the screen holding a web component with a closed declarative shadow root from the server wakes by the time it is scrolled to (#2470 review 15)', () =>
	wakes_by_scroll(`<x-dsd><template shadowrootmode="closed">${HOST}${CARD}</template></x-dsd>`, {
		asleep: false
	}));

it('a region below the screen holding a shadow host whose slotted box moves into its slot while watched wakes by the time it is scrolled to (#2470 review 15)', () =>
	wakes_by_scroll('<span class="s"><div slot="b" style="height: 50px">card</div></span>', {
		asleep: false,
		setup: (at) => {
			at
				.querySelector('.s')!
				.attachShadow({ mode: 'open' }).innerHTML = `${HOST}<slot name="a"></slot>`;
		},
		later: (at) => at.querySelector('[slot]')!.setAttribute('slot', 'a')
	}));

it('a region below the screen holding an element with no size and empty generated content stays asleep until it is scrolled to (#2470 review 15)', () =>
	wakes_by_scroll(`<span class="e"></span>${CARD}`, { asleep: true }));

it('a region holding an empty plain inline span that gets a shadow root after the watch starts is not told: no observer reports it, so it stays asleep even once scrolled to, as the docs say (#2470 review 16)', async () => {
	root = document.createElement('div');
	document.body.prepend(root);
	root.innerHTML = `${SHOWN}${below(R('<span class="d"></span>'))}`;
	const el = root.querySelector('ogygia-region')!;
	let fired = 0;
	let unseen = 0;
	once_on_screen(
		el,
		'0px',
		() => fired++,
		() => unseen++
	);
	await expect.poll(() => unseen, { timeout: 2_000 }).toBe(1);
	root.querySelector('.d')!.attachShadow({ mode: 'open' }).innerHTML = `${HOST}${CARD}`;
	await frame();
	scrollTo(0, innerHeight * 2);
	try {
		await frame();
		await frame();
		await frame();
		expect(fired, 'no record says the span got a shadow root').toBe(0);
		expect(on_screen(el)).toBe(false);
	} finally {
		scrollTo(0, 0);
	}
});

const W = `<div class="w">${CARD}</div>`;
const w_of = (at: Element) => at.querySelector<HTMLElement>('.w')!;

it('a region below the screen whose piece loses its box by a class on the piece wakes by the time it is scrolled to (#2470 review 16)', () =>
	wakes_by_scroll(W, { asleep: true, later: (at) => w_of(at).classList.add('c') }));

for (const [how, inner, later] of [
	['a class on an ancestor outside the region', W, (at: Element) => at.classList.add('open')],
	[
		'its inline style',
		W,
		(at: Element) => {
			w_of(at).style.display = 'contents';
		}
	],
	[
		'its inline style, hidden for a frame first',
		W,
		async (at: Element) => {
			w_of(at).style.display = 'none';
			await frame();
			w_of(at).style.display = 'contents';
		}
	],
	[
		'its inline style, inside a display: contents span',
		`<span style="display: contents">${W}</span>`,
		(at: Element) => {
			w_of(at).style.display = 'contents';
		}
	]
] as const)
	it(`a region below the screen whose piece loses its box by ${how} wakes by the time it is scrolled to (#2470 review 16)`, () =>
		wakes_by_scroll(inner, { asleep: true, later }));

it('a region below the screen holding an empty display: contents span with a closed declarative shadow root wakes by the time it is scrolled to (#2470 review 16)', () =>
	wakes_by_scroll(
		`<span style="display: contents"><template shadowrootmode="closed">${CARD}</template></span>`,
		{ asleep: false }
	));

it('a region below the screen holding a plain span whose closed declarative shadow root makes it display: contents wakes by the time it is scrolled to (#2470 review 16)', () =>
	wakes_by_scroll(`<span><template shadowrootmode="closed">${HOST}${CARD}</template></span>`, {
		asleep: false
	}));
