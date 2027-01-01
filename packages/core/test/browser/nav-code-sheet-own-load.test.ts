// EACH ISLAND FILE'S LOAD CLAIMS ONLY ITS OWN SHEETS (#3068). Two island files load at once, and
// each one's load puts its own sheet in the head. A navigation to a page that runs only one of them
// keeps that file's sheet and takes the other's out, as a fresh load of that page has only the one.
import { afterEach, expect, inject, test } from 'vitest';
import { from_b64 } from './b64.ts';
import { open_gate } from './fixtures/code-sheet-gate.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { SpaRouter } from '../../src/runtime/router.ts';

const A = '/test/browser/fixtures/code-sheet-island-a.ts';
const B = '/test/browser/fixtures/code-sheet-island-b.ts';
const HYDRATED = 'ogygia-region[data-hydrated]';

const real_fetch = window.fetch;
const home = location.href;
const sheets = () =>
	[...document.head.querySelectorAll('link[rel="stylesheet"]')]
		.map((l) => l.getAttribute('href') ?? '')
		.filter((h) => h.includes('region-sheet.css?'))
		.map((h) => h.slice(h.indexOf('?') + 1))
		.sort();
afterEach(() => {
	open_gate();
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	for (const l of document.head.querySelectorAll('link[href*="region-sheet.css?"]')) l.remove();
});

function regions(entries: readonly string[]): string {
	const doc = new DOMParser().parseFromString('', 'text/html');
	for (const entry of entries) {
		const at = doc.createElement('div');
		at.innerHTML = from_b64(inject('counter_ssr_b64'));
		at.querySelector('ogygia-region')!.setAttribute('entry', entry);
		doc.body.append(...at.childNodes);
	}
	return doc.body.innerHTML;
}

function page(entries: readonly string[], url: string): Response {
	const html = `<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>p</title></head><body>${regions(entries)}</body></html>`;
	const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
	Object.defineProperty(res, 'url', { value: new URL(url, location.origin).href });
	return res;
}

const hydrated = (n: number) =>
	expect.poll(() => document.querySelectorAll(HYDRATED).length, { timeout: 10_000 }).toBe(n);

test('two island files that load at once each keep only their own sheet through a navigation', async () => {
	window.fetch = async (input) => {
		const u = String(input);
		return page(u.includes('-only-a') ? [A] : [B], u);
	};
	document.body.innerHTML = regions([A, B]);
	bootDev();
	await expect.poll(sheets, { timeout: 10_000 }).toEqual(['a', 'b']);
	open_gate();
	await hydrated(2);

	const router = new SpaRouter();
	await router.navigate(new URL('/nav-code-sheet-own-load-only-a', location.href));
	await hydrated(1);
	expect(sheets()).toEqual(['a']);

	await router.navigate(new URL('/nav-code-sheet-own-load-only-b', location.href));
	await hydrated(1);
	expect(sheets()).toEqual(['b']);
});
