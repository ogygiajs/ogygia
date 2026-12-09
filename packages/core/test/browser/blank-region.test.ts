// A region waiting on a visible wake that draws nothing (no element, no text that shows; comments do
// not count) is marked blank by the viewport watch, so the empty-region style gives it a box the
// watch can see; one that draws text is left as it is (#2748).
import { afterEach, beforeAll, expect, test } from 'vitest';
import { lifeOf, scope, type Run } from '@ogygia/machine';
import { on_visible } from '../../src/runtime/arm-visible.ts';
import { reset_viewport } from '../../src/runtime/viewport.ts';
import { EMPTY_REGION_STYLE_TAG } from '../../src/empty-region-style.ts';

const BLANK = 'data-og-blank';
const COMMENTS = '<!--[--><!--]-->\n\t<!----> ';
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const until = async (ok: () => boolean) => {
	for (let i = 0; i < 60 && !ok(); i++) await frame();
	return ok();
};

beforeAll(() => document.head.insertAdjacentHTML('beforeend', EMPTY_REGION_STYLE_TAG));

let root: HTMLElement | null = null;
let owner = scope();
afterEach(() => {
	owner.close();
	owner = scope();
	root?.remove();
	root = null;
	scrollTo(0, 0);
	reset_viewport();
});

function armed(html: string): { el: HTMLElement; fired: () => number } {
	root = document.createElement('div');
	root.innerHTML = html;
	document.body.append(root);
	const el = root.querySelector<HTMLElement>('ogygia-region')!;
	let n = 0;
	const life = lifeOf(owner);
	on_visible(el, () => n++, undefined, { visit: () => life } as unknown as Run);
	return { el, fired: () => n };
}

const below = (region: string) =>
	`<div style="height: ${innerHeight * 3}px"></div>${region}<div style="height: ${innerHeight}px"></div>`;

test('a region waiting on a visible wake whose content is only comments and whitespace is marked blank, takes a box, and wakes once scrolled to (#2748)', async () => {
	const { el, fired } = armed(
		below(`<ogygia-region style="display:contents" wake="visible">${COMMENTS}</ogygia-region>`)
	);
	expect(await until(() => el.hasAttribute(BLANK))).toBe(true);
	expect(el.getClientRects().length).toBe(1);
	await frame();
	expect(fired()).toBe(0);
	el.scrollIntoView({ block: 'center' });
	expect(await until(() => fired() === 1)).toBe(true);
});

test('a region waiting on a visible wake that holds only text is not marked blank and stays display:contents in a flex row with a gap (#2748)', async () => {
	const { el } = armed(
		'<div data-row style="display:flex; gap:24px"><span data-a>a</span><ogygia-region style="display:contents" wake="visible">some text</ogygia-region><span data-b>b</span></div>'
	);
	await frame();
	await frame();
	expect(el.hasAttribute(BLANK)).toBe(false);
	expect(getComputedStyle(el).display).toBe('contents');
	const a = root!.querySelector('[data-a]')!.getBoundingClientRect();
	const text = document.createRange();
	text.selectNodeContents(el);
	expect(Math.round(text.getBoundingClientRect().left - a.right)).toBe(24);
});

test('the blank mark leaves a region when content lands before it wakes, and comes back if the content goes while it still waits (#2748)', async () => {
	const { el, fired } = armed(
		below(`<ogygia-region style="display:contents" wake="visible">${COMMENTS}</ogygia-region>`)
	);
	expect(await until(() => el.hasAttribute(BLANK))).toBe(true);
	const p = document.createElement('p');
	p.textContent = 'landed';
	el.append(p);
	expect(await until(() => !el.hasAttribute(BLANK))).toBe(true);
	expect(getComputedStyle(el).display).toBe('contents');
	p.remove();
	expect(await until(() => el.hasAttribute(BLANK))).toBe(true);
	el.append(document.createTextNode(' words '));
	expect(await until(() => !el.hasAttribute(BLANK))).toBe(true);
	expect(fired()).toBe(0);
});

test('the blank mark is the watch’s: it leaves the region when the watch ends and when the region wakes (#2748)', async () => {
	const first = armed(
		below(`<ogygia-region style="display:contents" wake="visible">${COMMENTS}</ogygia-region>`)
	);
	expect(await until(() => first.el.hasAttribute(BLANK))).toBe(true);
	owner.close();
	expect(first.el.hasAttribute(BLANK)).toBe(false);
	root!.remove();
	owner = scope();
	const woken = armed(
		below(`<ogygia-region style="display:contents" wake="visible">${COMMENTS}</ogygia-region>`)
	);
	expect(await until(() => woken.el.hasAttribute(BLANK))).toBe(true);
	woken.el.scrollIntoView({ block: 'center' });
	expect(await until(() => woken.fired() === 1)).toBe(true);
	expect(woken.el.hasAttribute(BLANK)).toBe(false);
});

test('a region whose whitespace draws a space of real size is still heard: its blank mark leaves when content lands (#2748)', async () => {
	const { el } = armed(
		below('<p>a<ogygia-region style="display:contents" wake="visible"> </ogygia-region>b</p>')
	);
	expect(await until(() => el.hasAttribute(BLANK))).toBe(true);
	await frame();
	expect(el.getBoundingClientRect().width).toBeGreaterThan(0);
	expect(el.getBoundingClientRect().height).toBeGreaterThan(0);
	el.append(document.createElement('p'));
	expect(await until(() => !el.hasAttribute(BLANK))).toBe(true);
});
