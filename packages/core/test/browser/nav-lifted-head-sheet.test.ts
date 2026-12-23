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
import { record_server_body } from '../../src/runtime/ownership.ts';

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

const STAYS_ENDPOINT = '/__ogygia__?id=abcabc2577bb&props=W3t9XQ&exp=9999999999&sig=stub';

test('a page sheet a region answer lifted stays, once, when the next page lists the same sheet in its own head', async () => {
	window.fetch = async (input) => {
		const u = String(input);
		if (u.includes('__ogygia__'))
			return html_response(
				`${PAGE_SHEET}<p class="lift-2577" data-served>hello</p>`,
				STAYS_ENDPOINT
			);
		return html_response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>c</title><style data-og-head="page.lift-2577">.lift-2577 { color: rgb(255, 0, 0); }</style></head><body><p class="lift-2577" data-c>c</p></body></html>`,
			u
		);
	};
	document.body.innerHTML = `<ogygia-region render="defer" when="load" endpoint="${STAYS_ENDPOINT}"><p data-fallback>…</p></ogygia-region>`;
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
	record_server_body(document.body, document.body, Array.from(document.body.childNodes));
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

test('a region that left the page before its answer landed keeps none of its sheets past the next navigation, and puts none back', async () => {
	const gate = await in_flight(
		'/__ogygia__?id=abcabc2579d1&props=W3t9XQ&exp=9999999999&sig=stub',
		page_with('', true)
	);
	await new SpaRouter().navigate(new URL('/nav-lifted-gone', location.href));
	expect(kept_sheets(), 'the kept region still waits to paint with them').toEqual({
		page: 1,
		css: 1
	});
	document.querySelector('[data-ogygia-keep]')!.remove();
	await new SpaRouter().navigate(new URL('/nav-lifted-gone-next', location.href));
	expect(kept_sheets(), 'no region uses them: the navigation takes them out').toEqual({
		page: 0,
		css: 0
	});
	const next = document.querySelector('[data-page="/nav-lifted-gone-next"]');
	expect(next).not.toBeNull();
	gate.resolve();
	await new Promise((r) => setTimeout(r, 300));
	expect(kept_sheets(), 'the answer of the region that left puts none back').toEqual({
		page: 0,
		css: 0
	});
	expect(getComputedStyle(next!).color).not.toBe('rgb(255, 0, 0)');
});

test('a region a navigation swaps out while its answer is still being placed leaves its sheets to that navigation, and puts none back', async () => {
	const gate = await in_flight(
		'/__ogygia__?id=abcabc2579d2&props=W3t9XQ&exp=9999999999&sig=stub',
		page_with('', false)
	);
	await new SpaRouter().navigate(new URL('/nav-lifted-swapped', location.href));
	expect(document.querySelector('[data-ogygia-keep]'), 'the swap took the region out').toBeNull();
	expect(kept_sheets(), 'no region on the next page uses them').toEqual({ page: 0, css: 0 });
	const next = document.querySelector('[data-page="/nav-lifted-swapped"]');
	expect(next).not.toBeNull();
	gate.resolve();
	await new Promise((r) => setTimeout(r, 300));
	expect(kept_sheets(), 'the answer of the region that left puts none back').toEqual({
		page: 0,
		css: 0
	});
	expect(getComputedStyle(next!).color).not.toBe('rgb(255, 0, 0)');
});

const EP = (id: string) => `/__ogygia__?id=abcabc2579${id}&props=W3t9XQ&exp=9999999999&sig=stub`;

test('a kept answer put back after a region on the next page lifted the same page sheet uses that sheet, never a second', async () => {
	const gate = Promise.withResolvers<void>();
	const fetched = Promise.withResolvers<void>();
	const K = '<style data-og-head="page.sk-r3">.sk-r3{color:rgb(3, 0, 0)}</style>';
	window.fetch = async (input) => {
		const u = String(input);
		if (u.includes('2579d8')) {
			fetched.resolve();
			return html_response(`${K}<p data-sk="kept">k</p>`, u);
		}
		if (u.includes('2579d9')) return html_response(`${K}<p data-sk="new">n</p>`, u);
		const path = new URL(u, location.origin).pathname;
		return html_response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>${path}</title></head><body><div data-ogygia-keep="ksk"></div><ogygia-region render="defer" when="load" endpoint="${EP('d9')}"><p>…</p></ogygia-region><p data-page class="sk-r3">p</p></body></html>`,
			u
		);
	};
	const held: ClientRealm[] = [
		{
			name: 'rewrite',
			client: {
				hooks: {
					answerParsed({ fragment }) {
						const kept = (fragment as unknown as Element).querySelector('[data-sk="kept"]');
						return (kept ? gate.promise : Promise.resolve()).then(() => {
							restore(fragment as unknown as Element);
						});
					}
				}
			}
		}
	];
	document.body.innerHTML = `<div data-ogygia-keep="ksk"><ogygia-region render="defer" when="load" endpoint="${EP('d8')}"><p>…</p></ogygia-region></div>`;
	subscribe_realms(held);
	bootDev(held);
	await fetched.promise;
	await new Promise((r) => setTimeout(r, 50));
	await new SpaRouter().navigate(new URL('/r3-samekey', location.href));
	await expect
		.poll(() => document.querySelector('[data-sk="new"]'), { timeout: 10_000 })
		.not.toBeNull();
	gate.resolve();
	await expect
		.poll(() => document.querySelector('[data-sk="kept"]'), { timeout: 10_000 })
		.not.toBeNull();
	await new Promise((r) => setTimeout(r, 100));
	expect(document.head.querySelectorAll('[data-og-head="page.sk-r3"]')).toHaveLength(1);
});

test('one answer with two page sheets of the same tag keeps both: the lift matches by key, not by kind', async () => {
	window.fetch = async (input) =>
		html_response(
			'<style data-og-head="page.k1-r3">.k1-r3{color:rgb(4, 0, 0)}</style><style data-og-head="page.k2-r3">.k2-r3{color:rgb(5, 0, 0)}</style><p data-tk class="k2-r3">t</p>',
			String(input)
		);
	document.body.innerHTML = `<ogygia-region render="defer" when="load" endpoint="${EP('da')}"><p>…</p></ogygia-region>`;
	subscribe_realms(realms);
	bootDev(realms);
	await expect.poll(() => document.querySelector('[data-tk]'), { timeout: 10_000 }).not.toBeNull();
	expect(getComputedStyle(document.querySelector('[data-tk]')!).color).toBe('rgb(5, 0, 0)');
});
