// A HOLE ANSWER LINKING A REGION SHEET THE PAGE ALREADY INLINED (#3386): a full load inlines the
// sheet as `<style data-ogygia-region-css="HREF">`, and a deferred answer seals and links it as
// `<link rel="stylesheet" href="HREF" data-ogygia-region-css>`. The answer's link is the same sheet
// by resolved URL, so the inlined style is reused and no link is appended beside it.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { find_sheet } from '../../src/runtime/region-sheets.ts';
import { region_fragment } from './_html.ts';

const SHEET = '/test/browser/fixtures/region-sheet.css';

beforeEach(() => {
	vi.stubEnv('DEV', false);
	init(link_boot());
});
afterEach(() => {
	vi.unstubAllEnvs();
	document.head.querySelectorAll('[data-ogygia-region-css]').forEach((n) => n.remove());
});

test('a hole answer linking a sheet the page already inlined reuses the style without appending a link', () => {
	const style = document.createElement('style');
	style.setAttribute('data-ogygia-region-css', SHEET);
	style.textContent = '.hole-inline{letter-spacing:3px}';
	document.head.append(style);
	region_fragment(
		`<link rel="stylesheet" href="${SHEET}" data-ogygia-region-css><p data-served>served</p>`
	);
	expect(
		document.head.querySelectorAll(`link[rel="stylesheet"][href="${SHEET}"]`).length,
		'no link appended for the sheet already inlined'
	).toBe(0);
	expect(
		document.head.querySelector(`style[data-ogygia-region-css="${SHEET}"]`),
		'the inlined style is the sheet'
	).toBe(style);
});

test('a whitespace-only region-css attr is no sheet URL', () => {
	const blank = document.createElement('style');
	blank.setAttribute('data-ogygia-region-css', '   ');
	blank.textContent = '.hole-blank{color:red}';
	document.head.append(blank);
	expect(
		find_sheet({ href: new URL('   ', document.baseURI).href }),
		'find_sheet ignores a whitespace-only attr'
	).toBeNull();
});

test('a hole answer style with a whitespace-only region-css attr is ignored', () => {
	region_fragment(
		`<style data-ogygia-region-css="   ">.hole-answered{letter-spacing:1px}</style><p data-answered>answered</p>`
	);
	expect(
		document.head.querySelectorAll('style[data-ogygia-region-css]'),
		'no style is hoisted for a whitespace-only attr'
	).toHaveLength(0);
});
