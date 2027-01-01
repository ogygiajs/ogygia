// A LATE SHEET KEEPS ITS PLACE IN THE CASCADE (#3080). A sheet an island file's dynamic import added
// after the file loaded is the page's from the start of the next navigation, so the next page's
// sheets around it go where a fresh load of that page puts them: one the page lists after it comes
// after it.
import { afterEach, expect, inject, test } from 'vitest';
import { from_b64 } from './b64.ts';
import { preload_sheet } from './fixtures/code-sheet-gate.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { SpaRouter } from '../../src/runtime/router.ts';

const ENTRY = '/test/browser/fixtures/code-sheet-late-order.ts';
const HYDRATED = 'ogygia-region[data-hydrated]';
const SHEET = new URL('./fixtures/region-sheet.css', import.meta.url).href;

const real_fetch = window.fetch;
const home = location.href;
const ours = () =>
	[...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
		.map((l) => l.href)
		.filter((h) => h.startsWith(`${SHEET}?order`))
		.map((h) => h.slice(SHEET.length));
afterEach(() => {
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	for (const l of document.head.querySelectorAll('link[href*="region-sheet.css?order"]'))
		l.remove();
});

test('a next page that lists a late sheet and then a new one keeps them in that order, as a fresh load does', async () => {
	const region = () => {
		const doc = new DOMParser().parseFromString(from_b64(inject('counter_ssr_b64')), 'text/html');
		doc.querySelector('ogygia-region')!.setAttribute('entry', ENTRY);
		return doc.body.innerHTML;
	};
	window.fetch = async (input) => {
		const res = new Response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>next</title><link rel="stylesheet" href="${SHEET}?order"><link rel="stylesheet" href="${SHEET}?order-next"></head><body>${region()}</body></html>`,
			{ status: 200, headers: { 'content-type': 'text/html' } }
		);
		Object.defineProperty(res, 'url', { value: new URL(String(input), location.origin).href });
		return res;
	};
	document.body.innerHTML = region();
	bootDev();
	await expect
		.poll(() => document.querySelector(HYDRATED) !== null, { timeout: 10_000 })
		.toBe(true);
	preload_sheet('order');
	expect(ours()).toEqual(['?order']);

	await new SpaRouter().navigate(new URL('/nav-code-sheet-late-order-next', location.href));
	expect(ours()).toEqual(['?order', '?order-next']);
});
