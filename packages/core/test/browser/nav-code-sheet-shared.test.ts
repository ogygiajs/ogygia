// A SHEET TWO ISLAND FILES SHARE IS EACH ONE'S (#3068). The second file's load finds the sheet
// already in the head (a bundler's preloader adds a link once), so nothing new appears for it. A
// navigation to a page that runs only the second file still has the sheet, as a fresh load does.
import { afterEach, expect, inject, test } from 'vitest';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { SpaRouter } from '../../src/runtime/router.ts';

const A = '/test/browser/fixtures/code-sheet-shared-a.ts';
const B = '/test/browser/fixtures/code-sheet-shared-b.ts';
const HYDRATED = 'ogygia-region[data-hydrated]';

const real_fetch = window.fetch;
const home = location.href;
const sheets = () =>
	[...document.head.querySelectorAll('link[rel="stylesheet"]')]
		.map((l) => l.getAttribute('href') ?? '')
		.filter((h) => h.includes('region-sheet.css?'))
		.map((h) => h.slice(h.indexOf('?') + 1));
afterEach(() => {
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	for (const l of document.head.querySelectorAll('link[href*="region-sheet.css?"]')) l.remove();
});

function region(entry: string): string {
	const doc = new DOMParser().parseFromString(from_b64(inject('counter_ssr_b64')), 'text/html');
	doc.querySelector('ogygia-region')!.setAttribute('entry', entry);
	return doc.body.innerHTML;
}

test('a sheet two island files share stays with a page that runs only the second', async () => {
	window.fetch = async (input) => {
		const res = new Response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>b</title></head><body>${region(B)}</body></html>`,
			{ status: 200, headers: { 'content-type': 'text/html' } }
		);
		Object.defineProperty(res, 'url', { value: new URL(String(input), location.origin).href });
		return res;
	};
	document.body.innerHTML = region(A);
	bootDev();
	await expect
		.poll(() => document.querySelector(HYDRATED) !== null, { timeout: 10_000 })
		.toBe(true);
	expect(sheets()).toEqual(['shared']);

	await new SpaRouter().navigate(new URL('/nav-code-sheet-shared-only-b', location.href));
	await expect
		.poll(() => document.querySelector(HYDRATED) !== null, { timeout: 10_000 })
		.toBe(true);
	expect(sheets()).toEqual(['shared']);
});
