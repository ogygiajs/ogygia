// A PARKED STYLESHEET LINK IS NO SHEET (#2700). When Kit inlines a page's small sheets, it puts their
// CSS in one plain `<style>` and leaves `<link rel="stylesheet" disabled media="(max-width: 0)">` for
// each. That link never loads and styles nothing, and the `<style>` leaves with its page. So a region
// that needs the sheet brings its own, which stays while the region does.
import { rootLife } from '@ogygia/machine';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { connected_regions } from '../../src/runtime/connected.ts';
import { region_fragment, take_answer } from '../../src/runtime/core.ts';
import { vouch_page_html } from '../../src/runtime/html-sink.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { record_server_body } from '../../src/runtime/ownership.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';

const SHEET = '/test/browser/fixtures/region-sheet.css';
const CSS = '.og-region-sheet-probe{color:rgb(0, 128, 0)}';
const GREEN = 'rgb(0, 128, 0)';
const KIT_INLINED = `<style>${CSS}</style><link href="${SHEET}" rel="stylesheet" disabled media="(max-width: 0)">`;
const REGION_STYLE = `<style data-ogygia-region-css="${SHEET}" data-og-owner="fp-parked">${CSS}</style>`;
const PROBE = '<p class="og-region-sheet-probe">probe</p>';

const real_fetch = window.fetch;
const home = location.href;
const head_before = new Set<Element>(document.head.children);
let page = rootLife();
let next = { head: '', body: '' };

beforeEach(() => {
	init(link_boot());
	document.body.innerHTML = '<p>first</p>';
	record_server_body(document.body, document.body, Array.from(document.body.childNodes));
	prepare_spa_document();
	window.fetch = async () =>
		new Response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>next</title>${next.head}</head><body>${next.body}</body></html>`,
			{ status: 200, headers: { 'content-type': 'text/html' } }
		);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	page.close();
	page = rootLife();
	for (const el of document.documentElement.querySelectorAll(':scope > ogygia-region')) el.remove();
	for (const el of Array.from(document.head.children)) if (!head_before.has(el)) el.remove();
});

/** The document loaded with `html` in its head. */
function page_head(html: string): void {
	document.head.insertAdjacentHTML('beforeend', html);
	runtime_session.adopt_document_head();
}

const go = () => new SpaRouter().navigate(new URL('/nav-parked-sheet-next', location.href));
const probe_color = () => getComputedStyle(document.querySelector('.og-region-sheet-probe')!).color;
const region_sheets = () => Array.from(document.head.querySelectorAll('[data-ogygia-region-css]'));

for (const [how, sheet] of [
	['links', `<link rel="stylesheet" href="${SHEET}" data-ogygia-region-css>`],
	['inlines', `<style data-ogygia-region-css="${SHEET}">${CSS}</style>`]
] as const)
	test(`a region whose answer ${how} a sheet Kit inlined keeps its styles on a next page without it`, async () => {
		vi.stubEnv('DEV', false);
		page_head(KIT_INLINED);
		const region = document.createElement('ogygia-region');
		document.documentElement.append(region);
		connected_regions.add(region, page);
		const answer = region_fragment(vouch_page_html(`${sheet}${PROBE}`), region, page);
		await answer.ready;
		region.replaceChildren(answer.frag);
		take_answer(region, answer);
		vi.unstubAllEnvs();
		expect(probe_color()).toBe(GREEN);

		next = { head: '', body: '<p>next</p>' };
		await go();
		expect(document.body.querySelector('p')?.textContent).toBe('next');
		expect(probe_color(), 'the kept region is still styled').toBe(GREEN);
	});

test('an answer that links a sheet Kit inlined waits for its own link, never the parked one', async () => {
	vi.stubEnv('DEV', false);
	page_head(KIT_INLINED);
	const region = document.createElement('ogygia-region');
	const answer = region_fragment(
		vouch_page_html(`<link rel="stylesheet" href="${SHEET}" data-ogygia-region-css>${PROBE}`),
		region,
		page
	);
	expect(answer.sheets.map((s) => (s as HTMLLinkElement).disabled)).toEqual([false]);
	await answer.ready;
});

test('a next page whose region inlines a sheet the last page had parked gets that sheet', async () => {
	page_head(KIT_INLINED);
	next = {
		head: REGION_STYLE,
		body: `<ogygia-region wake="none" data-og-fp="fp-parked">${PROBE}</ogygia-region>`
	};
	await go();
	expect(probe_color()).toBe(GREEN);
});

test('a region sheet beside a parked link of its URL leaves with its region', async () => {
	page_head(REGION_STYLE + KIT_INLINED);
	expect(region_sheets()).toHaveLength(1);
	next = { head: '', body: '<p>next</p>' };
	await go();
	expect(region_sheets()).toEqual([]);
});
