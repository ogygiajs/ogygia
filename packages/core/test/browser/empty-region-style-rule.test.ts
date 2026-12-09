import { expect, test } from 'vitest';
import { install_rules, runtime_rules } from '../../src/runtime/rules.ts';
import { EMPTY_REGION_STYLE_TAG } from '../../src/empty-region-style.ts';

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

test('a page that holds regions but not the empty-region style breaks the rule (#2722)', () => {
	document.body.innerHTML =
		'<ogygia-region style="display:contents"></ogygia-region><ogygia-region style="display:contents"><p>a</p></ogygia-region>';
	expect(style_rule()).toEqual(['2 regions on a page with no empty-region style']);
});

test('the same page with the style in its head keeps the rule', () => {
	document.head.insertAdjacentHTML('beforeend', EMPTY_REGION_STYLE_TAG);
	document.body.innerHTML = '<ogygia-region style="display:contents"></ogygia-region>';
	expect(style_rule()).toEqual([]);
});

test('the style gives an empty region an inline box until content lands, then its own display:contents again', async () => {
	document.body.innerHTML = '<ogygia-region style="display:contents"></ogygia-region>';
	const el = document.querySelector('ogygia-region')!;
	expect(getComputedStyle(el).display).toBe('inline');
	el.append(document.createComment('a comment keeps it empty'));
	expect(getComputedStyle(el).display).toBe('inline');
	el.append(document.createElement('p'));
	expect(getComputedStyle(el).display).toBe('contents');
});
