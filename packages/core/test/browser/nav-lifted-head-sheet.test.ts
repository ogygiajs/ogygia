// A SHEET A REGION ANSWER LIFTS INTO THE HEAD LEAVES WITH ITS PAGE (#2577, found by the simulator:
// gen 131, seed 131030). A rewrite's answer carries its sheets as `data-og-head` nodes, and the
// restorer lifts them into the page's head. A navigation to a page with no region that uses them
// takes them out, as a fresh load of that page never has them: a page sheet left behind styles the
// next page.
import { afterEach, expect, test } from 'vitest';
import type { PageGlobals } from '../../src/page-globals.ts';
import { restore } from '../../../rewrite/src/restore.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { subscribe_realms } from '../_hooks.ts';
import type { ClientRealm } from '../../src/runtime/client-plugins.ts';

const ENDPOINT = '/__ogygia__?id=abcabc2577aa&props=W3t9XQ&exp=9999999999&sig=stub';
const PAGE_SHEET = '<style data-og-head="page.lift-2577">.lift-2577{color:rgb(255, 0, 0)}</style>';
const SHADOW_SHEET =
	'<template data-og-head="x-lift.shadow"><style>b{color:rgb(0, 0, 255)}</style></template>';

const w = window as PageGlobals;
const realms: ClientRealm[] = [
	{
		name: 'rewrite',
		client: {
			hooks: {
				answerParsed({ fragment }) {
					restore(fragment as unknown as Element);
				}
			}
		}
	}
];

const real_fetch = window.fetch;
const home = location.href;
afterEach(() => {
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	w.__og_restore_log = undefined;
	document.head
		.querySelectorAll('[data-og-head], [data-ogygia-region-css]')
		.forEach((n) => n.remove());
});

function html_response(html: string, url: string): Response {
	const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
	Object.defineProperty(res, 'url', { value: new URL(url, location.origin).href });
	return res;
}

test('a page sheet a region answer lifted into the head leaves with the page, and styles none of the next one', async () => {
	window.fetch = async (input) => {
		const u = String(input);
		if (u.includes('__ogygia__'))
			return html_response(
				`${PAGE_SHEET}${SHADOW_SHEET}<p class="lift-2577" data-served>hello</p>`,
				ENDPOINT
			);
		return html_response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>b</title></head><body><p class="lift-2577" data-b>b</p></body></html>`,
			u
		);
	};
	document.body.innerHTML = `<ogygia-region render="defer" when="load" endpoint="${ENDPOINT}"><p data-fallback>…</p></ogygia-region>`;
	subscribe_realms(realms);
	bootDev(realms);
	await expect
		.poll(() => document.querySelector('[data-served]'), { timeout: 10_000 })
		.not.toBeNull();
	const lifted = () =>
		[...document.head.querySelectorAll('[data-og-head]')].map((n) =>
			n.getAttribute('data-og-head')
		);
	expect(lifted()).toEqual(['page.lift-2577', 'x-lift.shadow']);
	expect(getComputedStyle(document.querySelector('[data-served]')!).color).toBe('rgb(255, 0, 0)');

	await new SpaRouter().navigate(new URL('/nav-lifted-head-sheet-b', location.href));
	const b = document.querySelector('[data-b]');
	expect(b).not.toBeNull();
	expect(getComputedStyle(b!).color).not.toBe('rgb(255, 0, 0)');
	expect(lifted()).toEqual([]);
});

test('a page sheet a region answer lifted stays, once, when the next page lists the same sheet in its own head', async () => {
	window.fetch = async (input) => {
		const u = String(input);
		if (u.includes('__ogygia__'))
			return html_response(`${PAGE_SHEET}<p class="lift-2577" data-served>hello</p>`, ENDPOINT);
		return html_response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>c</title><style data-og-head="page.lift-2577">.lift-2577 { color: rgb(255, 0, 0); }</style></head><body><p class="lift-2577" data-c>c</p></body></html>`,
			u
		);
	};
	document.body.innerHTML = `<ogygia-region render="defer" when="load" endpoint="${ENDPOINT}"><p data-fallback>…</p></ogygia-region>`;
	subscribe_realms(realms);
	bootDev(realms);
	await expect
		.poll(() => document.querySelector('[data-served]'), { timeout: 10_000 })
		.not.toBeNull();

	await new SpaRouter().navigate(new URL('/nav-lifted-head-sheet-c', location.href));
	const c = document.querySelector('[data-c]');
	expect(c).not.toBeNull();
	expect(document.head.querySelectorAll('[data-og-head="page.lift-2577"]')).toHaveLength(1);
	expect(getComputedStyle(c!).color).toBe('rgb(255, 0, 0)');
});

const KEPT_ENDPOINT = '/__ogygia__?id=abcabc2579bb&props=W3t9XQ&exp=9999999999&sig=stub';
const PLACED_ENDPOINT = '/__ogygia__?id=abcabc2579cc&props=W3t9XQ&exp=9999999999&sig=stub';
const REGION_CSS =
	'<style data-ogygia-region-css="/kept-2579.css">.css-2579{color:rgb(0, 128, 0)}</style>';
const kept_page = (title: string) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>${title}</title></head><body><div data-ogygia-keep="kept-2579"></div><p data-page="${title}">${title}</p></body></html>`;

/** A kept region on the first page whose answer brings a page sheet and a region sheet; the hook
 *  holds the answer until `gate` settles. */
function kept_region(gate: Promise<void>, endpoint: string): void {
	window.fetch = async (input) => {
		const u = String(input);
		if (u.includes('__ogygia__'))
			return html_response(
				`${PAGE_SHEET}${REGION_CSS}<p class="lift-2577 css-2579-host" data-kept><span class="css-2579">kept</span></p>`,
				endpoint
			);
		return html_response(kept_page(new URL(u, location.origin).pathname), u);
	};
	const held: ClientRealm[] = [
		{
			name: 'rewrite',
			client: {
				hooks: {
					answerParsed({ fragment }) {
						return gate.then(() => {
							restore(fragment as unknown as Element);
						});
					}
				}
			}
		}
	];
	document.body.innerHTML = `<div data-ogygia-keep="kept-2579"><ogygia-region render="defer" when="load" endpoint="${endpoint}"><p data-fallback>…</p></ogygia-region></div>`;
	subscribe_realms(held);
	bootDev(held);
}

const kept_sheets = () => ({
	page: document.head.querySelectorAll('[data-og-head="page.lift-2577"]').length,
	css: document.head.querySelectorAll('[data-ogygia-region-css="/kept-2579.css"]').length
});
const kept_colors = () => ({
	page: getComputedStyle(document.querySelector('[data-kept]')!).color,
	css: getComputedStyle(document.querySelector('[data-kept] .css-2579')!).color
});

test('a kept region keeps the sheets its answer brought across a navigation to a page that does not list them', async () => {
	kept_region(Promise.resolve(), KEPT_ENDPOINT);
	await expect
		.poll(() => document.querySelector('[data-kept]'), { timeout: 10_000 })
		.not.toBeNull();
	await new SpaRouter().navigate(new URL('/nav-lifted-kept-b', location.href));
	expect(document.querySelector('[data-page="/nav-lifted-kept-b"]')).not.toBeNull();
	expect(kept_sheets()).toEqual({ page: 1, css: 1 });
	expect(kept_colors()).toEqual({ page: 'rgb(255, 0, 0)', css: 'rgb(0, 128, 0)' });
});

test('a kept region whose answer is still being placed when the page changes paints with the sheets that answer brought', async () => {
	const gate = Promise.withResolvers<void>();
	const fetched = Promise.withResolvers<void>();
	const real = window.fetch;
	kept_region(gate.promise, PLACED_ENDPOINT);
	const answer = window.fetch;
	window.fetch = async (input, init) => {
		const res = await answer(input, init);
		if (String(input).includes('__ogygia__')) fetched.resolve();
		return res;
	};
	try {
		await fetched.promise;
		await new Promise((r) => setTimeout(r, 50));
		await new SpaRouter().navigate(new URL('/nav-lifted-kept-c', location.href));
		expect(document.querySelector('[data-page="/nav-lifted-kept-c"]')).not.toBeNull();
		gate.resolve();
		await expect
			.poll(() => document.querySelector('[data-kept]'), { timeout: 10_000 })
			.not.toBeNull();
		expect(kept_sheets()).toEqual({ page: 1, css: 1 });
		expect(kept_colors()).toEqual({ page: 'rgb(255, 0, 0)', css: 'rgb(0, 128, 0)' });
	} finally {
		window.fetch = real;
	}
});

/** A kept region whose answer the hook holds until the returned gate settles, fetched and parsed
 *  by now; the router's pages come from `page_html` when given. */
async function in_flight(endpoint: string, page_html?: (path: string) => string) {
	const gate = Promise.withResolvers<void>();
	const fetched = Promise.withResolvers<void>();
	kept_region(gate.promise, endpoint);
	const answer = window.fetch;
	window.fetch = async (input, init) => {
		const u = String(input);
		if (page_html && !u.includes('__ogygia__'))
			return html_response(page_html(new URL(u, location.origin).pathname), u);
		const res = await answer(input, init);
		if (u.includes('__ogygia__')) fetched.resolve();
		return res;
	};
	await fetched.promise;
	await new Promise((r) => setTimeout(r, 50));
	return gate;
}

const page_with = (head: string, kept: boolean) => (path: string) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>${path}</title>${head}</head><body>${kept ? '<div data-ogygia-keep="kept-2579"></div>' : ''}<p class="lift-2577 css-2579" data-page="${path}">${path}</p></body></html>`;

test('a region sheet an answer puts back after a navigation stands before the page’s own sheets, as on a fresh load', async () => {
	const gate = await in_flight(
		'/__ogygia__?id=abcabc2579d4&props=W3t9XQ&exp=9999999999&sig=stub',
		page_with('<style data-app-2579>.css-2579{color:rgb(0, 0, 255)}</style>', true)
	);
	try {
		await new SpaRouter().navigate(new URL('/nav-lifted-order', location.href));
		gate.resolve();
		await expect
			.poll(() => document.querySelector('[data-kept]'), { timeout: 10_000 })
			.not.toBeNull();
		expect(kept_colors().css).toBe('rgb(0, 0, 255)');
		const order = [...document.head.children]
			.map((n) =>
				n.hasAttribute('data-app-2579')
					? 'page'
					: n.hasAttribute('data-ogygia-region-css')
						? 'region'
						: ''
			)
			.filter(Boolean);
		expect(order).toEqual(['region', 'page']);
	} finally {
		document.head.querySelectorAll('[data-app-2579]').forEach((n) => n.remove());
	}
});

test('an answer that lands after the next page listed a sheet of the same kind and key uses that one, never a second', async () => {
	const gate = await in_flight(
		'/__ogygia__?id=abcabc2579d6&props=W3t9XQ&exp=9999999999&sig=stub',
		page_with(
			'<style data-og-head="page.lift-2577">.lift-2577 { color: rgb(255, 0, 0); }</style>',
			true
		)
	);
	await new SpaRouter().navigate(new URL('/nav-lifted-same-key', location.href));
	gate.resolve();
	await expect
		.poll(() => document.querySelector('[data-kept]'), { timeout: 10_000 })
		.not.toBeNull();
	expect(kept_sheets().page).toBe(1);
	expect(kept_colors().page).toBe('rgb(255, 0, 0)');
});

test('a region that left the page before its answer landed puts none of its sheets back', async () => {
	const gate = await in_flight(
		'/__ogygia__?id=abcabc2579d1&props=W3t9XQ&exp=9999999999&sig=stub',
		page_with('', true)
	);
	await new SpaRouter().navigate(new URL('/nav-lifted-gone', location.href));
	expect(kept_sheets()).toEqual({ page: 0, css: 0 });
	document.querySelector('[data-ogygia-keep]')!.remove();
	const gone = document.querySelector('[data-page="/nav-lifted-gone"]');
	expect(gone).not.toBeNull();
	gate.resolve();
	await new Promise((r) => setTimeout(r, 300));
	expect(kept_sheets()).toEqual({ page: 0, css: 0 });
	expect(getComputedStyle(gone!).color).not.toBe('rgb(255, 0, 0)');
});
