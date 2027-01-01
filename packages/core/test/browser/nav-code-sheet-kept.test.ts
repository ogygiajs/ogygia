// A SHEET A KEPT REGION'S CODE BRINGS ON A LATER PAGE IS STILL ITS OWN (#3091). A kept region wakes
// once and lives on through navigations; a dynamic import of its file can add the file's CSS on any
// page it lives on. The next navigation claims that sheet for the region: it stays while the region
// does and leaves with the last page that has the region.
import { afterEach, expect, inject, test } from 'vitest';
import { from_b64 } from './b64.ts';
import { preload_sheet } from './fixtures/code-sheet-gate.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { SpaRouter } from '../../src/runtime/router.ts';

const KEPT = '/test/browser/fixtures/code-sheet-kept.ts';
const HYDRATED = 'ogygia-region[data-hydrated]';

const real_fetch = window.fetch;
const home = location.href;
const kept_sheet = () => document.head.querySelector('link[href*="region-sheet.css?kept"]');
afterEach(() => {
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	kept_sheet()?.remove();
});

const page = (path: string, kept: boolean) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>${path}</title></head><body>${kept ? '<div data-ogygia-keep="kept-3091"></div>' : ''}<p data-page="${path}">${path}</p></body></html>`;

test('a sheet a kept region’s dynamic import adds on a later page leaves with the last page that has the region', async () => {
	window.fetch = async (input) => {
		const url = new URL(String(input), location.origin);
		const res = new Response(page(url.pathname, url.pathname.includes('-b')), {
			status: 200,
			headers: { 'content-type': 'text/html' }
		});
		Object.defineProperty(res, 'url', { value: url.href });
		return res;
	};
	const meta = document.createElement('meta');
	meta.name = 'ogygia-router';
	meta.content = 'plain';
	document.head.append(meta);
	document.body.innerHTML = `<div data-ogygia-keep="kept-3091">${from_b64(inject('counter_ssr_b64'))}</div>`;
	document.querySelector('ogygia-region')!.setAttribute('entry', KEPT);
	bootDev();
	await expect
		.poll(() => document.querySelector(HYDRATED) !== null, { timeout: 10_000 })
		.toBe(true);
	const region = document.querySelector('ogygia-region');

	await new SpaRouter().navigate(new URL('/nav-code-sheet-kept-b', location.href));
	expect(document.querySelector('[data-page="/nav-code-sheet-kept-b"]')).not.toBeNull();
	expect(document.querySelector('ogygia-region')).toBe(region);
	preload_sheet('kept');
	const sheet = kept_sheet();
	expect(sheet).not.toBeNull();

	await new SpaRouter().navigate(new URL('/nav-code-sheet-kept-b2', location.href));
	expect(document.querySelector('[data-page="/nav-code-sheet-kept-b2"]')).not.toBeNull();
	expect(document.querySelector('ogygia-region')).toBe(region);
	expect(kept_sheet()).toBe(sheet);
	expect(sheet!.hasAttribute('data-ogygia-region-css')).toBe(true);

	await new SpaRouter().navigate(new URL('/nav-code-sheet-kept-c', location.href));
	expect(document.querySelector('[data-page="/nav-code-sheet-kept-c"]')).not.toBeNull();
	expect(document.querySelector('ogygia-region')).toBeNull();
	expect(kept_sheet()).toBeNull();
});
