// AN ANSWER BELONGS TO THE PAGE IT PAINTS INTO (#3119). A hole in a layout stays on screen across a
// navigation. Its answer can come in on one page and still wait for its sheet when the visitor goes
// to the next: it paints into the next page, so it waits for its sheet there, and its page facts
// join the next page's `page.data`, the page its islands hydrate on.
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { stringify } from 'devalue';
import { it_with_network_routes } from './_browsers.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { boot_link } from '../../src/runtime/lazy-link.ts';
import type { NavLink } from '../../src/runtime/boot-link.ts';
import { L_LOAD_DEVALUE } from '../../src/runtime/boot-link-index.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { seed_page_once } from '../../src/runtime/seeds.ts';
import { page_state, set_page } from '../../src/shims/page-store.svelte.ts';
import { _reset } from '../_frames.ts';
import { record_server_body } from '../../src/runtime/ownership.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		hold_downloads(path: string): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const SHEET = '/layout-hole-sheet-nav-held.css';
const ep = (id: string) => `/__ogygia__?id=${id}&props=W3t9XQ&exp=9999999999&sig=stub`;
const layout = (endpoint: string) =>
	`<header><ogygia-region render="defer" when="load" endpoint="${endpoint}"><p data-fallback>loading</p></ogygia-region></header>`;
const answer = (key: string) =>
	`<link rel="stylesheet" href="${SHEET}" data-ogygia-region-css><script type="application/ogygia-page-facts">${stringify({ [key]: true })}\x3C/script><p data-served>${key}</p>`;

const real_fetch = window.fetch;
const home = location.href;
let asked = 0;

function response(body: string, url: string): Response {
	const res = new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
	Object.defineProperty(res, 'url', { value: new URL(url, location.origin).href });
	return res;
}

/** The page has the layout hole at `endpoint`; the next page has it too, around other content,
 *  unless `next_keeps` is false. */
function serve(endpoint: string, key: string, next_keeps: boolean): void {
	window.fetch = async (input) => {
		const url = String(input);
		if (url.includes('__ogygia__')) {
			asked++;
			return response(answer(key), endpoint);
		}
		return response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>next</title></head><body>${next_keeps ? layout(endpoint) : ''}<main><p data-next>next</p></main></body></html>`,
			url
		);
	};
}

const sheets = () => document.head.querySelectorAll(`link[href="${SHEET}"]`);

/** `page.data` once the next hydrate took what answers queued for it. */
async function page_data(): Promise<Record<string, unknown>> {
	await (boot_link() as NavLink)[L_LOAD_DEVALUE]();
	seed_page_once();
	return page_state.data as Record<string, unknown>;
}

/** The layout hole's answer came in on the first page, and its sheet is still loading, when the
 *  visitor goes to the next page. */
async function answer_waits_across_navigation(
	endpoint: string,
	key: string,
	next_keeps: boolean
): Promise<HTMLElement> {
	await commands.hold_downloads(SHEET);
	vi.stubEnv('DEV', false);
	serve(endpoint, key, next_keeps);
	document.body.innerHTML = `${layout(endpoint)}<main><p>first</p></main>`;
	record_server_body(document.body, document.body, Array.from(document.body.childNodes));
	const hole = document.querySelector('ogygia-region') as HTMLElement;
	bootDev();
	await expect.poll(() => sheets().length, { timeout: 5_000 }).toBe(1);
	expect(hole.querySelector('[data-served]'), 'the answer waits for its sheet').toBeNull();
	vi.unstubAllEnvs();
	await new SpaRouter().navigate(new URL('/layout-hole-sheet-nav-next', location.href));
	expect(document.querySelector('[data-next]'), 'the next page is in').not.toBeNull();
	return hole;
}

/** The layout hole's answer waits on the first page, and the next page keeps the hole. */
async function answer_waits_on_first_page(endpoint: string, key: string): Promise<HTMLElement> {
	const hole = await answer_waits_across_navigation(endpoint, key, true);
	expect(document.querySelector('ogygia-region'), 'the layout hole stayed on screen').toBe(hole);
	expect(sheets(), 'the sheet its answer waits for stays in the head').toHaveLength(1);
	return hole;
}

/** The answer paints as its sheet's download ends, long before the 5 s cap on its wait. */
async function painted_soon(hole: HTMLElement): Promise<void> {
	await expect
		.poll(() => hole.querySelector('[data-served]'), {
			timeout: 1_000,
			message: 'the answer paints once its sheet’s download ends, not at the 5 s cap'
		})
		.not.toBeNull();
}

beforeAll(async () => {
	await import('../../src/runtime/hydrate-core.ts');
}, 120_000);
beforeEach(() => {
	asked = 0;
});
afterEach(async () => {
	vi.unstubAllEnvs();
	await commands.keep_downloads(SHEET);
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	document.body.innerHTML = '';
	for (const l of sheets()) l.remove();
	_reset();
	set_page({ data: {} });
});

it_with_network_routes(
	'a layout hole’s answer that waits for its sheet across a navigation keeps that sheet, and paints on the next page once its download ends',
	async () => {
		const hole = await answer_waits_on_first_page(ep('layoutnav001'), 'layout_waits');
		await new Promise((r) => setTimeout(r, 100));
		expect(
			hole.querySelector('[data-served]'),
			'the answer paints only once its sheet is in'
		).toBeNull();
		await commands.keep_downloads(SHEET);
		await painted_soon(hole);
		expect(asked, 'the hole asked once').toBe(1);
	}
);

it_with_network_routes(
	'a layout hole’s answer that waits for its sheet across a navigation brings its page facts to the next page',
	async () => {
		const hole = await answer_waits_on_first_page(ep('layoutnav002'), 'layout_facts');
		await commands.keep_downloads(SHEET);
		await painted_soon(hole);
		expect(asked, 'the hole asked once').toBe(1);
		const data = await page_data();
		expect(data.layout_facts, 'the painted answer’s page facts are in page.data').toBe(true);
	}
);

it_with_network_routes(
	'a hole the navigation takes out while its answer waits for its sheet leaves that sheet to the navigation, and paints nothing',
	async () => {
		const hole = await answer_waits_across_navigation(ep('layoutnav003'), 'layout_left', false);
		expect(hole.isConnected, 'the swap took the hole out').toBe(false);
		expect(sheets(), 'no region on the next page uses its sheet: it is taken out').toHaveLength(0);
		await commands.keep_downloads(SHEET);
		await new Promise((r) => setTimeout(r, 300));
		expect(hole.querySelector('[data-served]'), 'a hole that left paints nothing').toBeNull();
		expect(sheets(), 'nor puts its sheet back').toHaveLength(0);
	}
);
