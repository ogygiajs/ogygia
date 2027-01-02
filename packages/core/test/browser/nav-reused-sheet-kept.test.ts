// A PAGE'S OWN STYLESHEET A REGION REUSES STAYS WHILE THE REGION DOES (#2691 review). An answer's
// sheet, or a code sheet put back, that finds the same stylesheet already in the head uses the page's
// own plain link. A navigation to a page that does not list that link keeps it while a region on
// the page uses it, and takes it out once none does.
import { scope } from '@ogygia/machine';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { connected_regions } from '../../src/runtime/connected.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { record_server_body } from '../../src/runtime/ownership.ts';
import { note_code_sheets, use_code_sheets, use_sheets } from '../../src/runtime/region-sheets.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';

const SHEET = '/test/browser/fixtures/region-sheet.css';
const real_fetch = window.fetch;
const home = location.href;
const added: Element[] = [];
let page = scope();

beforeEach(() => {
	init(link_boot());
	document.body.innerHTML = '<p>first</p>';
	record_server_body(document.body, document.body, Array.from(document.body.childNodes));
	prepare_spa_document();
	window.fetch = async () =>
		new Response(
			'<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>next</title></head><body><p>next</p></body></html>',
			{ status: 200, headers: { 'content-type': 'text/html' } }
		);
});
afterEach(() => {
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	page.close();
	page = scope();
	for (const el of added.splice(0)) el.remove();
});

/** The page's own stylesheet link, as the server wrote it: a relative href, no marks. */
function page_link(query: string): HTMLLinkElement {
	const l = document.createElement('link');
	l.rel = 'stylesheet';
	l.setAttribute('href', `${SHEET}?${query}`);
	document.head.append(l);
	runtime_session.claim_page_head(l);
	added.push(l);
	return l;
}

/** A region that stays on the page through the navigation (outside the body the swap replaces). */
function kept_region(): Element {
	const region = document.createElement('ogygia-region');
	document.documentElement.append(region);
	added.push(region);
	connected_regions.add(region, page);
	return region;
}

test('a page link an answer reuses stays through a navigation that keeps its region', async () => {
	const link = page_link('answer');
	use_sheets(kept_region(), [link]);
	await new SpaRouter().navigate(new URL('/nav-reused-sheet-next', location.href));
	expect(document.querySelector('p')?.textContent).toBe('next');
	expect(link.isConnected).toBe(true);
});

test('a page link a code sheet comes back as stays through a navigation that keeps its region', async () => {
	const brought = document.createElement('link');
	brought.rel = 'stylesheet';
	brought.href = new URL(`${SHEET}?code`, location.href).href;
	added.push(brought);
	const module = { __og_css: ['./region-sheet.css?code'] };
	await note_code_sheets(
		'/test/browser/fixtures/code-sheet-island.ts',
		Promise.resolve().then(() => {
			document.head.append(brought);
			return module;
		})
	);
	brought.remove();
	const link = page_link('code');
	use_code_sheets(kept_region(), module);
	await new SpaRouter().navigate(new URL('/nav-reused-sheet-next', location.href));
	expect(link.isConnected).toBe(true);
});

test('a page link an island file lists stays through a navigation that keeps the region running that file', async () => {
	const link = page_link('listed');
	const module = { __og_css: ['./region-sheet.css?listed'] };
	await note_code_sheets('/test/browser/fixtures/code-sheet-island.ts', Promise.resolve(module));
	use_code_sheets(kept_region(), module);
	await new SpaRouter().navigate(new URL('/nav-reused-sheet-next', location.href));
	expect(link.isConnected).toBe(true);
});

test('once no region uses it, the next navigation takes the page link out', async () => {
	const link = page_link('left');
	const region = kept_region();
	use_sheets(region, [link]);
	region.remove();
	await new SpaRouter().navigate(new URL('/nav-reused-sheet-next', location.href));
	expect(link.isConnected).toBe(false);
});

test('a page link a body region uses goes out with the region in the one navigation that leaves both (#2700)', async () => {
	const link = page_link('swapped');
	const region = document.createElement('ogygia-region');
	document.body.append(region);
	connected_regions.add(region, page);
	use_sheets(region, [link]);
	await new SpaRouter().navigate(new URL('/nav-reused-sheet-next', location.href));
	expect(document.querySelector('p')?.textContent).toBe('next');
	expect(region.isConnected, 'the swap took the region out').toBe(false);
	expect(link.isConnected, 'nothing on the page uses the link').toBe(false);
});
