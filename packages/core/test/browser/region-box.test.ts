// A region takes no box of its own (the server writes it `display: contents`): where it lies is read
// from what it renders, by the same walk the viewport watch uses to decide it is on screen.
import { afterEach, expect, it } from 'vitest';
import { drawn_box } from '../../src/runtime/region-box.ts';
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

it('the box agrees with the viewport watch: on screen, it crosses the screen; with no box, it is not on screen', () => {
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
		expect(on_screen(near), inner).toBe(near_box !== null);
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

it('a region that draws only text, on screen, is seen on screen (#2470 review 1)', async () => {
	const el = region('hello');
	let fired = 0;
	once_on_screen(el, '0px', () => fired++);
	await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
});

it('a region that draws only text, below the fold, is seen once it is scrolled to, and not before (#2470 review 1)', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><ogygia-region style="display:contents">hello</ogygia-region><div style="height: ${innerHeight}px"></div>`;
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

for (const [shell, open, close] of [
	['a fixed-height wrapper', `<div style="height: ${5}00vh">`, '</div>'],
	[
		'a min-height layout shell',
		`<div style="min-height: 500vh; display: grid; align-content: start">`,
		'</div>'
	],
	['a scroll container', `<div style="height: 50vh; overflow: auto">`, '</div>']
] as const)
	it(`a region that draws only text, out of sight in ${shell}, is seen once what is above it shrinks, with no scroll and no change of page size (#2470 review 3)`, async () => {
		root = document.createElement('div');
		root.innerHTML = `${open}<div data-above style="height: ${innerHeight * 3}px"></div><ogygia-region style="display:contents">hello</ogygia-region>${close}`;
		document.body.prepend(root);
		const el = root.querySelector('ogygia-region')!;
		let fired = 0;
		once_on_screen(el, '0px', () => fired++);
		await frame();
		await frame();
		await frame();
		expect(fired).toBe(0);
		const height = document.documentElement.scrollHeight;
		root.querySelector<HTMLElement>('[data-above]')!.style.height = '10px';
		expect(document.documentElement.scrollHeight, 'the page is the same size').toBe(height);
		await expect.poll(() => fired, { timeout: 2_000 }).toBe(1);
	});

it('a region that draws only text, on screen, is on screen to a one-off read too, with nothing watching it (#2470 review 2)', () => {
	expect(on_screen(region('hello'))).toBe(true);
	reset_viewport();
	root!.remove();
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><ogygia-region style="display:contents">hello</ogygia-region>`;
	document.body.prepend(root);
	expect(on_screen(root.querySelector('ogygia-region')!)).toBe(false);
});

function text_box(el: Element): string {
	const range = document.createRange();
	range.selectNodeContents(el);
	const r = range.getBoundingClientRect();
	return [r.top, r.left, r.width, r.height].map((v) => v.toFixed(2)).join(' ');
}

for (const [where, open, close] of [
	['a block', '<div>', '</div>'],
	['a block, between words', '<div>before ', ' after</div>'],
	['a block styled by its first line and letter', '<div class="first">', '</div>'],
	['a flex row', '<div style="display: flex; gap: 7px"><b>x</b>', '<b>y</b></div>'],
	['a grid', '<div style="display: grid; grid-template-columns: 50px 1fr"><b>x</b>', '</div>'],
	['a box-less wrapper', '<div><span style="display: contents">', '</span></div>']
] as const)
	it(`a watched region that draws only text lays out the same while it is watched, in ${where}`, async () => {
		root = document.createElement('div');
		root.innerHTML = `<style>.first::first-line { font-size: 30px } .first::first-letter { color: red; font-size: 50px }</style>${open}<ogygia-region style="display:contents"> hello <span style="display: contents">there </span></ogygia-region>${close}`;
		document.body.prepend(root);
		const el = root.querySelector('ogygia-region')!;
		const parent = el.parentElement!;
		const laid = () => [
			text_box(el),
			...[parent, ...parent.querySelectorAll('b')].map((n) => {
				const r = n.getBoundingClientRect();
				return [r.top, r.left, r.width, r.height].map((v) => v.toFixed(2)).join(' ');
			})
		];
		const before = laid();
		const stop = watch_viewport(el, '0px', () => {});
		await expect.poll(() => (el as HTMLElement).style.display).toBe('inline');
		expect(laid()).toEqual(before);
		stop();
	});

it('a watched region that draws only text gets its own style back, byte for byte, when its watch stops, and when it gains an element', async () => {
	const el = region('hello');
	el.setAttribute('style', 'display:contents');
	const stop = watch_viewport(el, '0px', () => {});
	await expect.poll(() => (el as HTMLElement).style.display).toBe('inline');
	stop();
	expect(el.getAttribute('style')).toBe('display:contents');
	watch_viewport(el, '0px', () => {});
	await expect.poll(() => (el as HTMLElement).style.display).toBe('inline');
	el.append(document.createElement('div'));
	await Promise.resolve();
	expect(el.getAttribute('style'), 'back before the browser lays the element out').toBe(
		'display:contents'
	);
});

it('a watched region that draws only text next to other text in a flex row is left as it is, and counts as seen, since no observer can see it', async () => {
	root = document.createElement('div');
	root.innerHTML = `<div style="height: ${innerHeight * 3}px"></div><div style="display: flex">before <ogygia-region style="display:contents">hello</ogygia-region></div>`;
	document.body.prepend(root);
	const el = root.querySelector('ogygia-region')!;
	const heard: boolean[] = [];
	watch_viewport(el, '0px', (on) => heard.push(on));
	await expect.poll(() => heard).toEqual([true]);
	expect(el.getAttribute('style')).toBe('display:contents');
});
