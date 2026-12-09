import { expect, test } from 'vitest';
import { install_rules, runtime_rules } from '../../src/runtime/rules.ts';
import { EMPTY_REGION_CSS, EMPTY_REGION_STYLE_TAG } from '../../src/empty-region-style.ts';
import { CSR_FALSE_META } from '../../src/wire-markup.ts';

install_rules(false);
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
	document.body.innerHTML =
		'<ogygia-region style="display:contents" wake="visible"></ogygia-region>';
	const el = document.querySelector('ogygia-region')!;
	expect(getComputedStyle(el).display).toBe('inline');
	el.append(document.createComment('a comment keeps it empty'));
	expect(getComputedStyle(el).display).toBe('inline');
	el.append(document.createElement('p'));
	expect(getComputedStyle(el).display).toBe('contents');
});

const boxes = (attrs: string, inner = '') => {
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

test('a region waiting on a visible wake whose server HTML is only comments and whitespace takes a box, so it can be seen and wake (#2748)', () => {
	const inner = '<!--[--><!--]-->\n\t<!----> ';
	expect(boxes('wake="visible"', inner)).toBe(1);
	expect(boxes('render="defer" when="visible"', inner)).toBe(1);
	expect(boxes('wake="visible" data-hydrated=""', inner)).toBe(0);
	expect(boxes('wake="visible" hidden', inner)).toBe(0);
	expect(boxes('wake="load"', inner)).toBe(0);
});

test('a region waiting on a visible wake that holds only text takes an inline box until it wakes, then its own display:contents again (#2748)', () => {
	expect(boxes('wake="visible"', 'some text')).toBe(1);
	expect(boxes('wake="visible" data-hydrated=""', 'some text')).toBe(0);
});

test('the empty-region style is two rules, so a browser that drops the :has() rule keeps the :empty one (#2748)', () => {
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(EMPTY_REGION_CSS);
	expect(sheet.cssRules.length).toBe(2);
	expect((sheet.cssRules[0] as CSSStyleRule).selectorText).not.toContain(':has(');
});
