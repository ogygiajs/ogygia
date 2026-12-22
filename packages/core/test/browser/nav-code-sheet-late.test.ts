// A SHEET AN ISLAND FILE BRINGS LATER IS STILL ITS OWN (#3068). The build lists the CSS of an island
// file's dynamic imports too, and the preloader adds it when the import runs, after the file loaded.
// That sheet is the file's: it leaves with the last page that runs the file.
import { afterEach, expect, inject, test } from 'vitest';
import { from_b64 } from './b64.ts';
import { preload_sheet } from './fixtures/code-sheet-gate.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { SpaRouter } from '../../src/runtime/router.ts';

const LATE = '/test/browser/fixtures/code-sheet-late.ts';
const HYDRATED = 'ogygia-region[data-hydrated]';

const real_fetch = window.fetch;
const home = location.href;
const late = () => document.head.querySelector('link[href*="region-sheet.css?late"]');
afterEach(() => {
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	late()?.remove();
});

test('a sheet an island file’s dynamic import adds after it loaded leaves with the page that ran it', async () => {
	window.fetch = async (input) => {
		const res = new Response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>about</title></head><body><p data-about>about</p></body></html>`,
			{ status: 200, headers: { 'content-type': 'text/html' } }
		);
		Object.defineProperty(res, 'url', { value: new URL(String(input), location.origin).href });
		return res;
	};
	document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
	document.querySelector('ogygia-region')!.setAttribute('entry', LATE);
	bootDev();
	await expect
		.poll(() => document.querySelector(HYDRATED) !== null, { timeout: 10_000 })
		.toBe(true);
	preload_sheet('late');
	await expect.poll(() => late()?.hasAttribute('data-ogygia-region-css')).toBe(true);

	await new SpaRouter().navigate(new URL('/nav-code-sheet-late-about', location.href));
	expect(document.querySelector('[data-about]')).not.toBeNull();
	expect(late()).toBeNull();
});
