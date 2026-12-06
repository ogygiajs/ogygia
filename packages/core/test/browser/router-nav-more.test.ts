// A CLIENT NAVIGATION'S EDGES (runtime/router-nav.ts): scroll and its hold on a back step, the
// head's order and policy tags, the sheets it waits for, its hole batch, and the soft refresh.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { lifeOf } from '@ogygia/machine';
import { commands } from 'vitest/browser';
import { scope } from '@ogygia/machine';
import { it_with_network_routes } from './_browsers.ts';
import { history_room } from './_history-budget.ts';
import { in_head } from './_in-head.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { boot_link, init } from '../../src/runtime/lazy-link.ts';
import { connected_regions } from '../../src/runtime/connected.ts';
import { hold_scroll } from '../../src/runtime/router-nav.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import {
	L_FRAMES_STREAM,
	L_NOSCRIPT_READY,
	L_VOUCH_PAGE_ANSWER
} from '../../src/runtime/boot-link-index.ts';
import { hear, hear_none } from '../_hooks.ts';
import { patch } from '../_patch.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		hold_downloads(path: string): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const real_fetch = window.fetch;
const real_report = window.reportError;
let spies = scope();
const home = location.href;
const home_head = [...document.head.children];

type Page = {
	head?: string;
	body: string;
	marker?: string;
	gate?: Promise<unknown>;
	landed?: string;
};
let pages: Record<string, Page> = {};
const fetched: string[] = [];

function serve() {
	window.fetch = async (input: RequestInfo | URL) => {
		const url = new URL(String(input instanceof Request ? input.url : input), location.href);
		fetched.push(url.pathname);
		const page = pages[url.pathname];
		if (!page) return new Response('', { status: 404 });
		await page.gate;
		const res = new Response(
			`<!doctype html><html><head><meta name="ogygia-router" content="${page.marker ?? 'plain'}"><meta name="ogygia-csr" content="false">${page.head ?? ''}</head><body>${page.body}</body></html>`,
			{ status: 200, headers: { 'content-type': 'text/html' } }
		);
		if (page.landed) {
			const landed = new URL(page.landed, location.href).href;
			Object.defineProperty(res, 'redirected', { value: true });
			Object.defineProperty(res, 'url', { value: landed });
		}
		return res;
	};
}

function gate(): { wait: Promise<void>; open: () => void } {
	let open = () => {};
	const wait = new Promise<void>((resolve) => (open = resolve));
	return { wait, open };
}

const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const TALL = '<div style="height: 6000px"></div>';

let r: SpaRouter;
let handed: string[];
/** the soft refreshes that handed the page to the browser */
let reloads = 0;

beforeEach(async () => {
	await history_room();
	init(link_boot());
	pages = {};
	fetched.length = 0;
	handed = [];
	document.body.innerHTML = '<p>first</p>';
	runtime_session.adopt_document_head();
	prepare_spa_document();
	window.reportError = () => {};
	serve();
	r = new SpaRouter();
	vi.spyOn(r, 'hand_off').mockImplementation((url) => {
		handed.push(url.pathname);
		if (r.nav.now.kind !== 'idle') r.nav.go('idle');
	});
	reloads = 0;
	vi.spyOn(r, 'reload').mockImplementation(() => void reloads++);
});
afterEach(() => {
	sessionStorage.removeItem('ogygia:soft-refresh-reload');
	window.fetch = real_fetch;
	window.reportError = real_report;
	spies.close();
	spies = scope();
	for (const el of Array.from(document.head.children)) if (!home_head.includes(el)) el.remove();
	document.head.append(...home_head.filter((el) => !el.isConnected));
	history.replaceState(null, '', home);
	document.body.innerHTML = '';
	document.documentElement.style.overflowAnchor = '';
	scrollTo(0, 0);
});

async function go(path: string, opts: Parameters<SpaRouter['navigate']>[1] = {}) {
	await r.navigate(new URL(path, location.href), opts);
	await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
	expect(handed).toEqual([]);
}

/** A page-owned head node, as the server sent it. */
function owned(html: string): Element {
	const t = document.createElement('template');
	t.innerHTML = html;
	const el = t.content.firstElementChild!;
	document.head.append(el);
	runtime_session.claim_page_head(el);
	return el;
}

test('a commit that throws under a view transition skips the transition', async () => {
	let skipped = 0;
	patch(
		spies,
		document,
		'startViewTransition',
		() =>
			((update: () => void) => {
				update();
				return {
					ready: Promise.resolve(),
					finished: Promise.resolve(),
					updateCallbackDone: Promise.resolve(),
					skipTransition: () => void skipped++
				};
			}) as never
	);
	const g = globalThis as { __og_restore_adopt?: () => void };
	g.__og_restore_adopt = () => {
		throw new Error('adopt broke');
	};
	pages['/rn-vt-throws'] = { marker: '', body: '<p>next</p>' };
	try {
		await r.navigate(new URL('/rn-vt-throws', location.href));
		await expect.poll(() => handed).toEqual(['/rn-vt-throws']);
	} finally {
		delete g.__og_restore_adopt;
	}
	expect(skipped).toBe(1);
});

test('a navigation whose page restorer never loads gives the visit to the browser once the wait for it is over, and swaps nothing in', async () => {
	const g = globalThis as { __og_restore_ready?: PromiseLike<void> };
	g.__og_restore_ready = new Promise<void>(() => {});
	pages['/rn-restorer-never'] = { body: '<p>next</p>' };
	try {
		void r.navigate(new URL('/rn-restorer-never', location.href));
		await expect.poll(() => handed, { timeout: 8_000 }).toEqual(['/rn-restorer-never']);
	} finally {
		delete g.__og_restore_ready;
	}
	expect(document.body.textContent).not.toContain('next');
});

test('a navigation whose page restorer fails to load gives the visit to the browser at once, without waiting out the restorer wait', async () => {
	const g = globalThis as { __og_restore_ready?: PromiseLike<void> };
	const failed = Promise.reject(new Error('the restorer chunk failed'));
	failed.catch(() => {});
	g.__og_restore_ready = failed;
	pages['/rn-restorer-failed'] = { body: '<p>next</p>' };
	try {
		void r.navigate(new URL('/rn-restorer-failed', location.href));
		await expect.poll(() => handed, { timeout: 1_500 }).toEqual(['/rn-restorer-failed']);
	} finally {
		delete g.__og_restore_ready;
	}
	expect(document.body.textContent).not.toContain('next');
});

test('a navigation waiting for the page restorer stops waiting when a later one starts: the later one swaps in, the earlier is never handed off', async () => {
	const g = globalThis as {
		__og_restore_ready?: PromiseLike<void>;
		__og_restore?: (root: unknown) => number;
	};
	g.__og_restore_ready = new Promise<void>(() => {});
	pages['/rn-restorer-first'] = { body: '<p>earlier</p>' };
	pages['/rn-restorer-later'] = { body: '<p>later</p>' };
	try {
		const first = r.navigate(new URL('/rn-restorer-first', location.href));
		await expect.poll(() => fetched).toContain('/rn-restorer-first');
		await frame();
		g.__og_restore = () => 0;
		await go('/rn-restorer-later');
		let settled = false;
		void first.then(() => (settled = true));
		await expect.poll(() => settled, { timeout: 1_000 }).toBe(true);
	} finally {
		delete g.__og_restore_ready;
		delete g.__og_restore;
	}
	expect(document.body.textContent).toContain('later');
	expect(document.body.textContent).not.toContain('earlier');
	expect(handed).toEqual([]);
});

test('a navigation that replaces the entry keeps the scroll where it is', async () => {
	document.body.innerHTML = `<p>first</p>${TALL}`;
	scrollTo(0, 300);
	pages['/rn-replace'] = { body: `<p>next</p>${TALL}` };
	await go('/rn-replace', { replace: true });
	expect(scrollY).toBeCloseTo(300, 0);
});

test('a back step puts its page where the visitor left it', async () => {
	pages['/rn-pop-scroll'] = { body: `<p>back</p>${TALL}` };
	await go('/rn-pop-scroll', {
		push: false,
		type: 'popstate',
		pop: {
			id: 'rn-pop-scroll',
			url: new URL('/rn-pop-scroll', location.href),
			scroll: { x: 0, y: 700 },
			focus: null
		}
	});
	expect(scrollY).toBeCloseTo(700, 0);
});

test('the new page’s preload links are read once it is in', async () => {
	const scan = vi.spyOn(r, 'scan_preload_links');
	pages['/rn-scan'] = { body: '<a href="/x" data-sveltekit-preload-data="eager">x</a>' };
	await go('/rn-scan');
	expect(scan).toHaveBeenCalledTimes(1);
});

test('a kept island’s head copies are retired once the swap has settled which islands stayed', async () => {
	const live = document.createElement('meta');
	live.setAttribute('name', 'rn-island');
	live.setAttribute('content', 'kept');
	document.head.append(live);
	runtime_session.island_head.add(live);
	pages['/rn-retire'] = {
		head: '<meta name="rn-island" content="kept">',
		body: '<p>next</p>'
	};
	await go('/rn-retire');
	expect(document.head.querySelectorAll('meta[name="rn-island"]')).toHaveLength(1);
	expect(live.isConnected).toBe(true);
	runtime_session.island_head.delete(live);
	live.remove();
});

test('a region inside a shadow root makes the navigation a whole-body swap', async () => {
	const host = document.createElement('div');
	const root = host.attachShadow({ mode: 'open' });
	const inner = document.createElement('ogygia-region');
	root.append(inner);
	document.body.append(host);
	const life = scope();
	connected_regions.add(inner, life);
	let reconciled: boolean | undefined;
	hear({ navigated: (e) => void (reconciled = e.reconciled) });
	pages['/rn-shadow'] = { body: '<p>next</p>' };
	try {
		await go('/rn-shadow');
	} finally {
		hear_none();
		life.close();
	}
	expect(reconciled).toBe(false);
});

test('an SVG <title> in the next page’s body is no page title: the page gets no <title>', async () => {
	pages['/rn-svg-title'] = { body: '<svg><title>icon</title></svg>' };
	await go('/rn-svg-title');
	expect(document.head.querySelectorAll('title')).toHaveLength(0);
});

test('the runtime’s own module script and a dev server sheet stay across a page that does not list them', async () => {
	const script = owned(
		'<script type="module" data-ogygia-runtime src="data:text/javascript,void%200"></script>'
	);
	const sheet = owned(
		'<link rel="stylesheet" href="data:text/css," data-vite-dev-id="/src/a.css">'
	);
	pages['/rn-keep'] = { body: '<p>next</p>' };
	await go('/rn-keep');
	expect(script.isConnected).toBe(true);
	expect(sheet.isConnected).toBe(true);
});

test('head policy tags of the next page never go in', async () => {
	pages['/rn-deny'] = {
		head: '<meta http-equiv="refresh" content="999;url=/elsewhere"><base href="/evil/">',
		body: '<p>next</p>'
	};
	await go('/rn-deny');
	expect(document.head.querySelector('meta[http-equiv="refresh"]')).toBe(null);
	expect(document.head.querySelector('base')).toBe(null);
});

test('head policy tags and a runtime script inside a next-page head node never go in: a parsed page runs no script, so its <noscript> holds real elements (#2497)', async () => {
	pages['/rn-deny-inside'] = {
		head: '<noscript><meta http-equiv="refresh" content="999;url=/elsewhere"><base href="/evil/"><script type="module" data-ogygia-runtime src="data:text/javascript,void%200"></script></noscript>',
		body: '<p>next</p>'
	};
	await go('/rn-deny-inside');
	expect(document.head.querySelector('meta[http-equiv="refresh"]')).toBe(null);
	expect(document.head.querySelector('base')).toBe(null);
	expect(document.head.querySelector('noscript script[data-ogygia-runtime]')).toBe(null);
});

test('a style or stylesheet inside a next-page <noscript> never applies: with scripts on, a full load reads noscript as text (#2523)', async () => {
	pages['/rn-noscript'] = {
		head: '<noscript><style>body{--rn-zz:one}</style><link rel="stylesheet" href="data:text/css,body{--rn-zy:two}"></noscript>',
		body: '<noscript><style>body{--rn-zx:three}</style></noscript><p>next</p>'
	};
	await go('/rn-noscript');
	expect(document.querySelector('noscript style, noscript link')).toBe(null);
	expect(document.head.querySelector('noscript')?.textContent).toContain(
		'<style>body{--rn-zz:one}</style>'
	);
	expect(document.body.querySelector('noscript')?.textContent).toContain('--rn-zx:three');
	await frame();
	const css = getComputedStyle(document.body);
	expect([
		css.getPropertyValue('--rn-zz'),
		css.getPropertyValue('--rn-zy'),
		css.getPropertyValue('--rn-zx')
	]).toEqual(['', '', '']);
});

test('a next-page head node with nothing before it goes in at the top of the head', async () => {
	owned('<meta name="rn-kept" content="1">');
	pages['/rn-top'] = { head: '<meta name="rn-kept" content="1">', body: '<p>next</p>' };
	await go('/rn-top');
	expect(document.head.firstElementChild?.getAttribute('name')).toBe('ogygia-router');
});

it_with_network_routes(
	'a next-page sheet that fails to load does not hold the swap to the cap',
	async () => {
		const failing = '/rn-no-such-sheet.css';
		await commands.drop_downloads(failing, 1);
		let failed_at = 0;
		const heard = (e: Event) => {
			if ((e.target as Element).getAttribute?.('href') === failing) failed_at = performance.now();
		};
		document.addEventListener('error', heard, true);
		pages['/rn-sheet-404'] = {
			head: `<link rel="stylesheet" href="${failing}">`,
			body: '<p id="next">next</p>'
		};
		try {
			await go('/rn-sheet-404');
		} finally {
			document.removeEventListener('error', heard, true);
			await commands.keep_downloads(failing);
		}
		expect(failed_at).toBeGreaterThan(0);
		expect(performance.now() - failed_at).toBeLessThan(1_000);
	}
);

it_with_network_routes('a disabled next-page sheet is not waited for', async () => {
	const held = '/rn-sheet-disabled.css';
	await commands.hold_downloads(held);
	pages['/rn-sheet-disabled'] = {
		head: `<link rel="stylesheet" href="${held}" disabled media="(max-width: 0)">`,
		body: '<p>next</p>'
	};
	try {
		const t0 = performance.now();
		await go('/rn-sheet-disabled');
		expect(performance.now() - t0).toBeLessThan(1_500);
	} finally {
		await commands.keep_downloads(held);
	}
});

it_with_network_routes(
	'a next-page sheet waited for loads at high priority, in its fresh-load place',
	async () => {
		const held = '/rn-sheet-place.css';
		await commands.hold_downloads(held);
		owned('<meta name="rn-anchor" content="1">');
		owned('<meta name="rn-tail" content="1">');
		pages['/rn-sheet-place'] = {
			head: `<meta name="rn-anchor" content="1"><link rel="stylesheet" href="${held}"><meta name="rn-tail" content="1">`,
			body: '<p>next</p>'
		};
		try {
			void r.navigate(new URL('/rn-sheet-place', location.href));
			const link = await in_head(`link[href="${held}"]`);
			expect(link.getAttribute('fetchpriority')).toBe('high');
			expect(link.previousElementSibling?.getAttribute('name')).toBe('rn-anchor');
		} finally {
			await commands.keep_downloads(held);
		}
		await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
	}
);

test('only the next page’s load-timed holes join the navigation’s batch', async () => {
	const asked: string[][] = [];
	const link = link_boot();
	const stream = link[L_FRAMES_STREAM];
	link[L_FRAMES_STREAM] = (endpoints: string[]) => {
		asked.push(endpoints);
		return Promise.resolve();
	};
	const ep = (id: string) => `/__ogygia__?id=${id}&props=W3t9XQ&exp=9999999999&sig=stub`;
	pages['/rn-batch'] = {
		body: `<ogygia-region render="defer" endpoint="${ep('load')}"></ogygia-region><ogygia-region render="defer" when="visible" endpoint="${ep('visible')}"></ogygia-region>`
	};
	try {
		await go('/rn-batch');
	} finally {
		link[L_FRAMES_STREAM] = stream;
	}
	expect(asked).toEqual([[ep('load')]]);
});

test('a soft refresh that landed at another address merges nothing of it and reloads the page', async () => {
	pages['/rn-soft-r/a/b'] = { body: '<p>b</p>' };
	await go('/rn-soft-r/a/b');
	pages['/rn-soft-r/a/b'] = {
		head: '<link rel="preload" as="image" href="x.png">',
		body: '<p>b</p>',
		landed: '/rn-soft-r/z'
	};
	await r.invalidateAll();
	expect(document.head.querySelector('link[rel="preload"]')).toBeNull();
	expect(reloads).toBe(1);
});

test('a soft refresh reads the head against the address on screen', async () => {
	pages['/rn-soft-h/a/b'] = { body: '<p>b</p>' };
	await go('/rn-soft-h/a/b');
	pages['/rn-soft-h/a/b'] = {
		head: '<link rel="preload" as="image" href="x.png">',
		body: '<p>b</p>'
	};
	await r.invalidateAll();
	expect(document.head.querySelector('link[rel="preload"]')?.getAttribute('href')).toBe(
		'/rn-soft-h/a/x.png'
	);
	expect(reloads).toBe(0);
});

test('a soft refresh lets go of the region head nodes the refreshed page no longer lists', async () => {
	pages['/rn-soft-release'] = { body: '<p>a</p>' };
	await go('/rn-soft-release');
	const sheet = owned('<style data-ogygia-region-css="/_app/gone.css">.gone{}</style>');
	await r.invalidateAll();
	expect(sheet.isConnected).toBe(false);
});

test('a soft refresh a newer one took over ends quietly and merges nothing', async () => {
	const first = gate();
	pages['/rn-soft-two'] = { head: '<meta name="rn-v" content="0">', body: '<p>a</p>' };
	await go('/rn-soft-two');
	pages['/rn-soft-two'] = {
		head: '<meta name="rn-v" content="1">',
		body: '<p>a</p>',
		gate: first.wait
	};
	const older = r.invalidateAll();
	await expect.poll(() => fetched.filter((p) => p === '/rn-soft-two').length).toBe(2);
	pages['/rn-soft-two'] = { head: '<meta name="rn-v" content="2">', body: '<p>a</p>' };
	await r.invalidateAll();
	first.open();
	await expect(older).resolves.toBeUndefined();
	expect(document.head.querySelector('meta[name="rn-v"]')?.getAttribute('content')).toBe('2');
});

/** Is the scroll hold on? (The browser's anchoring is off while it is.) */
const holding = () => document.documentElement.style.overflowAnchor === 'none';

test('the hold gives the page its scroll anchoring back when it ends', async () => {
	document.body.innerHTML = TALL;
	document.documentElement.style.overflowAnchor = 'auto';
	const visit = scope();
	hold_scroll({ x: 0, y: 900 }, lifeOf(visit));
	expect(holding()).toBe(true);
	visit.close();
	expect(document.documentElement.style.overflowAnchor).toBe('auto');
});

test('a visit already over holds nothing', () => {
	document.body.innerHTML = TALL;
	const visit = scope();
	visit.close();
	hold_scroll({ x: 0, y: 900 }, lifeOf(visit));
	expect(scrollY).toBeCloseTo(900, 0);
	expect(holding()).toBe(false);
});

test('the visitor’s wheel ends the hold', async () => {
	document.body.innerHTML = `<ogygia-region entry="/never.js" wake="load"></ogygia-region>${TALL}`;
	const visit = scope();
	hold_scroll({ x: 0, y: 900 }, lifeOf(visit));
	expect(holding()).toBe(true);
	window.dispatchEvent(new WheelEvent('wheel'));
	expect(holding()).toBe(false);
	visit.close();
});

test('the app’s own scroll ends the hold', async () => {
	document.body.innerHTML = `<ogygia-region entry="/never.js" wake="load"></ogygia-region>${TALL}`;
	const visit = scope();
	hold_scroll({ x: 0, y: 900 }, lifeOf(visit));
	scrollTo(0, 100);
	await frame();
	expect(holding()).toBe(false);
	visit.close();
});

test('a page too short for the saved place is held at its bottom, and taken there once it grows', async () => {
	document.body.innerHTML = `<ogygia-region entry="/never.js" wake="load"></ogygia-region><div id="grow" style="height: 1500px"></div>`;
	const visit = scope();
	hold_scroll({ x: 0, y: 3000 }, lifeOf(visit));
	await frame();
	await frame();
	expect(holding()).toBe(true);
	(document.getElementById('grow') as HTMLElement).style.height = '6000px';
	await frame();
	await frame();
	expect(scrollY).toBeCloseTo(3000, 0);
	visit.close();
});

test.each([
	[
		'a load region above',
		'<ogygia-region entry="/never.js" wake="load" style="display:block;height:10px"></ogygia-region>',
		true
	],
	[
		'an idle region above',
		'<ogygia-region entry="/never.js" wake="idle" style="display:block;height:10px"></ogygia-region>',
		true
	],
	[
		'an interaction region above',
		'<ogygia-region entry="/never.js" wake="interaction" style="display:block;height:10px"></ogygia-region>',
		false
	],
	[
		'a visible region that ends above the place',
		'<ogygia-region entry="/never.js" wake="visible" style="display:block;height:10px"></ogygia-region>',
		false
	],
	[
		'a load region below the place',
		'<div style="height: 2000px"></div><ogygia-region entry="/never.js" wake="load" style="display:block;height:10px"></ogygia-region>',
		false
	]
])('%s: the hold waits for it: %s', async (_, html, waits) => {
	document.body.innerHTML = `${html}${TALL}`;
	const visit = scope();
	hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
	await frame();
	await frame();
	await frame();
	expect(holding()).toBe(waits);
	visit.close();
});

test('a region inside another region above wakes with it: the hold ends when the outer one has', async () => {
	document.body.innerHTML = `<ogygia-region id="outer" entry="/never.js" wake="load" style="display:block;height:20px"><ogygia-region entry="/never-inner.js" wake="load"></ogygia-region></ogygia-region>${TALL}`;
	const visit = scope();
	hold_scroll({ x: 0, y: 1200 }, lifeOf(visit));
	const outer = document.getElementById('outer')!;
	outer.setAttribute('data-hydrated', '');
	outer.dispatchEvent(new CustomEvent('ogygia:hydrated', { bubbles: true }));
	await frame();
	await frame();
	await frame();
	expect(holding()).toBe(false);
	visit.close();
});

/** Allocates and drops a few hundred megabytes, so the engine collects what nothing holds. */
async function pressure(): Promise<void> {
	for (let n = 0; n < 6; n++) {
		const junk: unknown[] = [];
		for (let k = 0; k < 40; k++)
			junk.push(
				new ArrayBuffer(8 << 20),
				Array.from({ length: 1 << 16 }, () => ({}))
			);
		junk.length = 0;
		await new Promise((done) => setTimeout(done, 30));
	}
}

test('a navigation cancelled while it waits for the noscript scan lets go of its build', async () => {
	const link = boot_link() as unknown as unknown[];
	const real_vouch = link[L_VOUCH_PAGE_ANSWER] as (u: URL, h: string) => unknown;
	const real_scan = link[L_NOSCRIPT_READY];
	let ref: WeakRef<URL> | null = null;
	let asked = 0;
	const never = new Promise(() => {});
	link[L_VOUCH_PAGE_ANSWER] = (dest: URL, html: string) => {
		if (dest.pathname === '/rn-cancel-landed') ref = new WeakRef(dest);
		return real_vouch(dest, html);
	};
	link[L_NOSCRIPT_READY] = (own: string) => {
		if (!own.includes('cancel-me')) return undefined;
		asked++;
		return never;
	};
	try {
		pages['/rn-cancel'] = { body: '<noscript>cancel-me</noscript>', landed: '/rn-cancel-landed' };
		pages['/rn-cancel-landed'] = { body: '<noscript>cancel-me</noscript>' };
		pages['/rn-after'] = { body: '<p>after</p>' };
		void r.navigate(new URL('/rn-cancel', location.href));
		await expect.poll(() => asked).toBe(1);
		await go('/rn-after');
		expect(ref).not.toBe(null);
		for (let round = 0; round < 8 && ref!.deref() !== undefined; round++) await pressure();
		expect(ref!.deref()).toBe(undefined);
	} finally {
		link[L_VOUCH_PAGE_ANSWER] = real_vouch;
		link[L_NOSCRIPT_READY] = real_scan;
	}
});
