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
	document.head.querySelectorAll('[data-og-head]').forEach((n) => n.remove());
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
