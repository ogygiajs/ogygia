import { afterEach, beforeEach, expect, test } from 'vitest';
import { install_rules, runtime_rules } from '../../src/runtime/rules.ts';
import { EMPTY_REGION_CSS, EMPTY_REGION_STYLE_TAG } from '../../src/empty-region-style.ts';
import { CSR_FALSE_META } from '../../src/wire-markup.ts';

install_rules(false);

let head_before: ReadonlySet<Node> = new Set();
beforeEach(() => {
	head_before = new Set(document.head.childNodes);
});
afterEach(() => {
	for (const n of Array.from(document.head.childNodes)) if (!head_before.has(n)) n.remove();
});

/** The page's head carries the empty-region style, as the handle writes it. */
const styled = () => document.head.insertAdjacentHTML('beforeend', EMPTY_REGION_STYLE_TAG);
const style_rule = () =>
	runtime_rules
		.broken()
		.filter((b) => b.code === 'rule_empty_region_style')
		.map((b) => b.detail);

test('a page with no region needs no empty-region style', () => {
	document.body.innerHTML = '<p>text</p>';
	expect(style_rule()).toEqual([]);
});

test('a page whose head ogygia did not write (an app without its handle) holds regions with no empty-region style and keeps the rule', () => {
	document.body.innerHTML =
		'<ogygia-region style="display:contents" wake="visible"></ogygia-region><ogygia-region style="display:contents"><p>a</p></ogygia-region>';
	expect(style_rule()).toEqual([]);
});

test('a page that holds regions but not the empty-region style breaks the rule (#2722)', () => {
	document.head.insertAdjacentHTML('beforeend', CSR_FALSE_META);
	document.body.innerHTML =
		'<ogygia-region style="display:contents"></ogygia-region><ogygia-region style="display:contents"><p>a</p></ogygia-region>';
	expect(style_rule()).toEqual(['2 regions on a page with no empty-region style']);
});

test('the same page with the style in its head keeps the rule', () => {
	document.head.insertAdjacentHTML('beforeend', EMPTY_REGION_STYLE_TAG);
	document.body.innerHTML = '<ogygia-region style="display:contents"></ogygia-region>';
	expect(style_rule()).toEqual([]);
});

test('the style gives an empty region waiting on a visible wake an inline box until content lands, then its own display:contents again', async () => {
	styled();
	document.body.innerHTML =
		'<ogygia-region style="display:contents" wake="visible"></ogygia-region>';
	const el = document.querySelector('ogygia-region')!;
	expect(getComputedStyle(el).display).toBe('inline');
	el.append(document.createComment('a comment keeps it empty'));
	expect(getComputedStyle(el).display).toBe('inline');
	el.append(document.createElement('p'));
	expect(getComputedStyle(el).display).toBe('contents');
});

test('the style leaves an empty nested region waiting on a visible wake display:contents: it wakes with its parent, never on its own (#2750)', () => {
	styled();
	document.body.innerHTML =
		'<ogygia-region style="display:contents" data-hydrated><ogygia-region style="display:contents" wake="visible" data-nested></ogygia-region></ogygia-region>';
	const nested = document.querySelector('[data-nested]')!;
	expect(getComputedStyle(nested).display).toBe('contents');
});

const boxes = (attrs: string, inner = '') => {
	if (!document.head.querySelector('style[data-ogygia-empty-style]')) styled();
	document.body.innerHTML = `<ogygia-region style="display:contents" ${attrs}>${inner}</ogygia-region>`;
	return document.querySelector('ogygia-region')!.getClientRects().length;
};

test('an empty region that wakes on load takes no box, asleep or awake (a toast host in a grid takes no cell)', () => {
	expect(boxes('wake="load"')).toBe(0);
	expect(boxes('wake="load" data-hydrated=""')).toBe(0);
	expect(boxes('wake="idle"')).toBe(0);
	expect(boxes('wake="interaction"')).toBe(0);
	expect(boxes('')).toBe(0);
	expect(boxes('wake="none"')).toBe(0);
});

test('an empty region waiting on a visible wake takes a box, and once it woke and rendered nothing it takes none', () => {
	expect(boxes('wake="visible"')).toBe(1);
	expect(boxes('wake="visible" margin="200px"')).toBe(1);
	expect(boxes('wake="visible" data-hydrated=""')).toBe(0);
});

test('a hidden empty region waiting on a visible wake takes no box', () => {
	expect(boxes('wake="visible" hidden')).toBe(0);
	expect(boxes('render="defer" when="visible" hidden')).toBe(0);
});

test('an empty deferred region fetched when visible takes a box until its answer lands, and one fetched on load takes none unless its island wakes when visible', () => {
	expect(boxes('render="defer" when="visible"')).toBe(1);
	expect(boxes('render="defer" when="visible" wake="load"')).toBe(1);
	expect(boxes('render="defer" when="visible" data-hydrated=""')).toBe(0);
	expect(boxes('render="defer" when="load"')).toBe(0);
	expect(boxes('render="defer" when="load" wake="visible"')).toBe(1);
	expect(boxes('render="defer" when="load" wake="visible" data-hydrated=""')).toBe(0);
});

test('an empty live region that refreshes when visible takes a box, so a restored or cached page still refreshes it, and one that refreshes on load takes none', () => {
	expect(boxes('wake="none" remount="swr" when="visible"')).toBe(1);
	expect(boxes('wake="none" remount="swr" when="visible" hidden')).toBe(0);
	expect(boxes('wake="none" remount="swr" when="load"')).toBe(0);
});

test('a region the viewport watch marked blank, holding only comments and whitespace, takes a box while it waits on a visible wake (#2748)', () => {
	const inner = '<!--[--><!--]-->\n\t<!----> ';
	expect(boxes('wake="visible" data-og-blank=""', inner)).toBe(1);
	expect(boxes('render="defer" when="visible" data-og-blank=""', inner)).toBe(1);
	expect(boxes('wake="visible" data-og-blank="" data-hydrated=""', inner)).toBe(0);
	expect(boxes('wake="visible" data-og-blank="" hidden', inner)).toBe(0);
	expect(boxes('wake="load" data-og-blank=""', inner)).toBe(0);
});

test('a region waiting on a visible wake that holds only text takes no box: its text draws where the region stands (#2748)', () => {
	expect(boxes('wake="visible"', 'some text')).toBe(0);
	expect(boxes('wake="visible"', '<!--[--><!--]-->\n\t<!----> ')).toBe(0);
});

test('an empty region waiting on a visible wake whose wake failed takes no box: the failed mark ends the wait (#2735)', () => {
	expect(boxes('wake="visible" data-og-failed=""')).toBe(0);
	expect(boxes('render="defer" when="visible" data-og-failed=""')).toBe(0);
	expect(boxes('wake="visible" data-og-blank="" data-og-failed=""')).toBe(0);
	expect(boxes('render="defer" when="visible" data-og-blank="" data-og-failed=""')).toBe(0);
});

test('the empty-region style selector excludes the failed mark (#2735)', () => {
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(EMPTY_REGION_CSS);
	const selector = (sheet.cssRules[0] as CSSStyleRule).selectorText;
	expect(selector).toContain('data-og-failed');
});

test('a page whose head ogygia did not write (a foreign head) holds an empty visible region with no style and keeps the rule: the style and its CSP hash are the handle’s, a documented limit (#2735)', () => {
	document.body.innerHTML =
		'<ogygia-region style="display:contents" wake="visible"></ogygia-region>';
	expect(style_rule()).toEqual([]);
	expect(document.head.querySelector('style[data-ogygia-empty-style]')).toBeNull();
	expect(getComputedStyle(document.querySelector('ogygia-region')!).display).toBe('contents');
});

test('the empty-region style is one rule every engine keeps: :empty before paint, the blank mark after the watch (#2748)', () => {
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(EMPTY_REGION_CSS);
	expect(sheet.cssRules.length).toBe(1);
	const selector = (sheet.cssRules[0] as CSSStyleRule).selectorText;
	expect(selector).toContain(':empty');
	expect(selector).toContain('data-og-blank');
	expect(selector).not.toContain(':has(');
});

const blank_rule = () =>
	runtime_rules
		.broken()
		.filter((b) => b.code === 'rule_blank_region_boxed')
		.map((b) => b.detail);

test('a region marked blank that the empty-region style did not reach breaks the blank-region rule: the watch cannot see it (#2748)', () => {
	document.head.querySelector('style[data-ogygia-empty-style]')?.remove();
	document.body.innerHTML =
		'<ogygia-region style="display:contents" wake="visible" entry="carousel" data-og-blank=""><!----> </ogygia-region>';
	expect(blank_rule()).toEqual([
		'carousel is marked blank and waits on a visible wake, but the empty-region style did not reach it'
	]);
	document.head.insertAdjacentHTML('beforeend', EMPTY_REGION_STYLE_TAG);
	expect(blank_rule()).toEqual([]);
});

test('a marked region that failed keeps the blank-region rule: the style no longer reaches it because the wait ended (#2735)', () => {
	styled();
	document.body.innerHTML =
		'<ogygia-region style="display:contents" wake="visible" entry="carousel" data-og-blank="" data-og-failed=""><!----> </ogygia-region>';
	expect(blank_rule()).toEqual([]);
});

test('a region marked blank that holds content breaks the blank-region rule: the mark is stale (#2748)', () => {
	document.body.innerHTML =
		'<ogygia-region style="display:contents" wake="visible" entry="card" data-og-blank=""><p>card</p></ogygia-region>';
	expect(blank_rule()).toEqual(['card is marked blank but draws content']);
});

test('a woken or hidden region marked blank keeps the blank-region rule (#2748)', () => {
	document.body.innerHTML =
		'<ogygia-region style="display:contents" wake="visible" data-og-blank="" hidden></ogygia-region><ogygia-region style="display:contents" wake="load" data-og-blank=""></ogygia-region>';
	expect(blank_rule()).toEqual([]);
});

test('a region marked blank inside a hidden ancestor keeps the blank-region rule: the style reached it, and it is hidden with its page part, not lost (#2748)', () => {
	styled();
	document.body.innerHTML =
		'<div style="display:none"><ogygia-region style="display:contents" wake="visible" entry="tab" data-og-blank=""><!----> </ogygia-region></div><details><summary>s</summary><ogygia-region style="display:contents" wake="visible" entry="more" data-og-blank=""></ogygia-region></details>';
	expect(blank_rule()).toEqual([]);
});
