// THE ROUTER'S OWN STEP BACK IS NEVER JUDGED (#2885). A guard cancels the visitor's Backs and
// Forwards, and the visitor presses them quickly, so the browser has several in its line before the
// first popstate. The steps are the browser's own (`history.back()`, `history.forward()`, run as
// each engine queues them), so this holds what the formal rig (which orders the steps itself)
// cannot: how a real browser lines up the router's own step behind the visitor's.
import { afterEach, expect, test, vi } from 'vitest';
import { observe, scope, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { ENGINE } from './_browsers.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';

const ROOT = '/own-step/';
const path_of = (page: string) => `${ROOT}${page}`;
const body_of = (page: string) => `<main data-page="${page}">${page}</main>`;
const html_of = (page: string) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"><title>${page}</title></head><body>${body_of(page)}</body></html>`;

const home = location.href;
let owner: Scope = scope();
afterEach(() => {
	owner.close();
	vi.restoreAllMocks();
	history.replaceState(null, '', home);
});

/** A router on page `a`, started as the runtime starts it, its page fetches answered at once, with
 *  a guard that cancels a Back or Forward when `cancels` says so (the count of the ones asked about
 *  before it), every one by default; its listeners go when the test ends. */
function start(cancels: (asked: number) => boolean = () => true): {
	r: SpaRouter;
	seen: { asked: number; pops: number; place: string };
} {
	owner = scope();
	init(link_boot());
	const seen = { asked: 0, pops: 0, place: 'none' };
	owner.defer(
		observe((name, _from, next) => {
			if (name === 'history place' && next) seen.place = next.kind;
		})
	);
	patch(owner, window, 'fetch', () => (input: RequestInfo | URL) => {
		const url = new URL(String(input instanceof Request ? input.url : input), location.href);
		return Promise.resolve(
			new Response(html_of(url.pathname.slice(ROOT.length)), {
				headers: { 'content-type': 'text/html', 'cache-control': 'no-store' }
			})
		);
	});
	history.replaceState(null, '', path_of('a'));
	document.body.innerHTML = body_of('a');
	if (!document.querySelector('meta[name="ogygia-router"]')) {
		const meta = document.createElement('meta');
		meta.name = 'ogygia-router';
		document.head.append(meta);
		owner.defer(() => meta.remove());
	}
	runtime_session.adopt_document_head();
	prepare_spa_document();
	const r = new SpaRouter();
	r.bust_page_cache();
	r.beforeNavigate((nav) => {
		if (nav.type !== 'popstate') return;
		if (cancels(seen.asked++)) nav.cancel();
	});
	const added: Array<[EventTarget, string, EventListenerOrEventListenerObject | null, unknown]> =
		[];
	const hearing = scope();
	for (const target of [window, document, navigation] as EventTarget[])
		patch(
			hearing,
			target,
			'addEventListener',
			(add) =>
				function (this: EventTarget, type, fn, options) {
					added.push([this, type, fn, options]);
					return add.call(this, type, fn, options);
				}
		);
	try {
		r.start();
	} finally {
		hearing.close();
	}
	owner.defer(() => {
		for (const [target, type, fn, options] of added)
			target.removeEventListener(type, fn, options as EventListenerOptions);
	});
	const pop = () => seen.pops++;
	addEventListener('popstate', pop);
	owner.defer(() => removeEventListener('popstate', pop));
	return { r, seen };
}

function click(href: string): void {
	const a = document.createElement('a');
	a.href = href;
	document.body.append(a);
	try {
		a.click();
	} finally {
		a.remove();
	}
}

const on_screen = () => document.querySelector('main[data-page]')?.getAttribute('data-page');
const in_bar = () => location.pathname.slice(ROOT.length);

/** The browser is back on the page on screen, at its address, and stays there while any step still
 *  in the browser's line lands. */
async function back_on(r: SpaRouter, page: string): Promise<void> {
	await expect.poll(() => `${in_bar()} ${on_screen()} ${r.nav.$kind}`).toBe(`${page} ${page} idle`);
	for (let i = 0; i < 20; i++) await new Promise((done) => setTimeout(done, 10));
	expect(`${in_bar()} ${on_screen()} ${r.nav.$kind}`).toBe(`${page} ${page} idle`);
}

test("two quick Backs a guard cancels, the second onto an entry the app pushed before the page, ask the guard at most once a Back, and the browser ends on the page's entry", async () => {
	const { r, seen } = start();
	history.pushState({ app: 1 }, '', path_of('x'));
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	history.back();
	history.back();
	await back_on(r, 'b');
	expect(seen.asked).toBeLessThanOrEqual(2);
});

test("a step of the router's the browser drops ends at its bound: the router stops waiting for it, and judges the next step as any other", async () => {
	const { r, seen } = start();
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	const dropped = scope();
	patch(dropped, navigation, 'traverseTo', () => () => {
		const never = new Promise<NavigationHistoryEntry>(() => {});
		return { committed: never, finished: never };
	});
	history.back();
	await expect.poll(() => `${seen.asked} ${seen.place}`).toBe('1 returning');
	await expect.poll(() => seen.place, { timeout: 6_000 }).toBe('off');
	expect(`${in_bar()} ${on_screen()} ${r.nav.$kind}`).toBe('a b idle');
	dropped.close();
	history.forward();
	await expect.poll(() => seen.place).toBe('on');
	expect(seen.asked).toBe(1);
	history.back();
	await back_on(r, 'b');
	expect(seen.asked).toBe(2);
});

test("the visitor's Backs and Forwards while the router's step is out keep its first bound: the router stops waiting STEP_MS after the step went out, while the visitor still steps, not after the visitor's last step", async () => {
	const { r, seen } = start();
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	const dropped = scope();
	patch(dropped, navigation, 'traverseTo', () => () => {
		const never = new Promise<NavigationHistoryEntry>(() => {});
		return { committed: never, finished: never };
	});
	let off = -1;
	let steps = 0;
	dropped.defer(
		observe((name, _from, next) => {
			if (name === 'history place' && next?.kind === 'off' && off < 0) off = steps;
		})
	);
	const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
	history.back();
	await expect.poll(() => `${seen.asked} ${seen.place}`).toBe('1 returning');
	for (const page of ['b', 'a', 'b', 'a', 'b', 'a']) {
		await wait(900);
		if (page === 'b') history.forward();
		else history.back();
		await expect.poll(() => in_bar()).toBe(page);
		steps++;
	}
	dropped.close();
	expect(off).toBeGreaterThanOrEqual(0);
	expect(off).toBeLessThan(steps);
});

test("a step of the router's the browser starts and then drops at once (its marked navigate, then a navigateerror and its promises rejected) is taken again, long before its bound: the guard is asked once, and the browser ends on the page's entry", async () => {
	const { r, seen } = start();
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	const dropping = scope();
	let dropped = 0;
	patch(dropping, navigation, 'traverseTo', (go) => (key, options) => {
		if (dropped++ > 0) return go.call(navigation, key, options);
		navigation.dispatchEvent(Object.assign(new Event('navigate'), { info: options?.info }));
		navigation.dispatchEvent(new Event('navigateerror'));
		const aborted = Promise.reject(new DOMException('Navigation aborted', 'AbortError'));
		return { committed: aborted, finished: aborted };
	});
	history.back();
	await expect.poll(() => `${dropped} ${seen.place}`, { timeout: 1_000 }).toBe('2 on');
	dropping.close();
	await back_on(r, 'b');
	expect(seen.asked).toBe(1);
});

test("the router's step back, landing after a Forward onto the page's entry and a Back the guard lets through, is the router's own: the guard is asked once a visitor's step, and the browser ends on the page the visitor went to", async () => {
	const { r, seen } = start((asked) => asked === 1);
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	click(path_of('c'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('c idle');
	history.back();
	await back_on(r, 'b');
	const held: Array<() => void> = [];
	const holding = scope();
	patch(holding, navigation, 'traverseTo', (go) => (key, options) => {
		const committed = Promise.withResolvers<NavigationHistoryEntry>();
		const finished = Promise.withResolvers<NavigationHistoryEntry>();
		held.push(() => {
			const step = go.call(navigation, key, options) as Required<NavigationResult>;
			step.committed.then(committed.resolve, committed.reject);
			step.finished.then(finished.resolve, finished.reject);
		});
		return { committed: committed.promise, finished: finished.promise };
	});
	const pops = seen.pops;
	history.back();
	await expect.poll(() => `${seen.pops - pops} ${seen.asked} ${held.length}`).toBe('1 2 1');
	history.forward();
	await expect.poll(() => seen.pops - pops).toBe(2);
	history.back();
	await expect.poll(() => `${seen.pops - pops} ${on_screen()} ${r.nav.$kind}`).toBe('3 a idle');
	holding.close();
	for (const step of held.splice(0)) step();
	await back_on(r, 'a');
	expect(seen.asked).toBe(3);
});

test("a Back and a Forward together, a guard cancelling, from the page's own entry with an entry the app pushed after it, ask the guard at most once a step, and the browser ends on the page's entry", async () => {
	const { r, seen } = start();
	click(path_of('b'));
	await expect.poll(() => `${on_screen()} ${r.nav.$kind}`).toBe('b idle');
	history.pushState({ app: 1 }, '', path_of('y'));
	history.back();
	await expect.poll(() => seen.pops).toBe(1);
	expect(seen.asked).toBe(0);
	history.back();
	history.forward();
	if (ENGINE === 'firefox') {
		// @why Firefox, given a Forward right after a Back, moves its history onto the Forward's entry without its popstate, and drops every `traverseTo` after it (test: packages/core/test/browser/router-history-own-step.test.ts › a step of the router's the browser drops ends at its bound: the router stops waiting for it, and judges the next step as any other)
		await expect.poll(() => seen.place, { timeout: 6_000 }).toBe('off');
		expect(`${in_bar()} ${on_screen()} ${r.nav.$kind}`).toBe('a b idle');
		expect(seen.asked).toBe(1);
		return;
	}
	await back_on(r, 'b');
	expect(seen.asked).toBeLessThanOrEqual(2);
});
