import { expect, vi } from 'vitest';
import { observe, scope, type AnyMachine, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';

const ROOT = '/own-step/';
/** The address of `page`, under the root these tests' pages share. */
export const path_of = (page: string) => `${ROOT}${page}`;
const body_of = (page: string) => `<main data-page="${page}">${page}</main>`;
const html_of = (page: string) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"><title>${page}</title></head><body>${body_of(page)}</body></html>`;

/** What a test saw: see `start`. */
export type Seen = {
	asked: number;
	pops: number;
	place: string;
	returns: number;
	bounds: number;
	machine?: AnyMachine;
};

const home = location.href;
let owner: Scope = scope();

/** The test's router listeners, patches and mocks go, and the browser's entry is the test page's
 *  address again: each file runs it after each test. */
export function end(): void {
	owner.close();
	vi.restoreAllMocks();
	history.replaceState(null, '', home);
}

/** A router on page `a`, started as the runtime starts it, its page fetches answered at once, with
 *  a guard that cancels a Back or Forward when `cancels` says so (the count of the ones asked about
 *  before it), every one by default; its listeners go when the test ends. `place` is where this
 *  router's `machine` is (not an earlier test's router's), and `returns` counts its own steps back
 *  that landed (`returning` to `on`), `bounds` its steps back that ended at their bound
 *  (`returning` to `off`). */
export function start(cancels: (asked: number) => boolean = () => true): {
	r: SpaRouter;
	seen: Seen;
} {
	owner = scope();
	init(link_boot());
	const seen: Seen = { asked: 0, pops: 0, place: 'none', returns: 0, bounds: 0 };
	owner.defer(
		observe((name, from, next, machine) => {
			if (name !== 'history place' || !next) return;
			if (from.kind === 'none') seen.machine ??= machine;
			if (machine !== seen.machine) return;
			if (from.kind === 'returning' && next.kind === 'on') seen.returns++;
			if (from.kind === 'returning' && next.kind === 'off') seen.bounds++;
			seen.place = next.kind;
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

/** A click on a link to `href`, as the visitor's. */
export function click(href: string): void {
	const a = document.createElement('a');
	a.href = href;
	document.body.append(a);
	try {
		a.click();
	} finally {
		a.remove();
	}
}

/** The page on screen. */
export const on_screen = () => document.querySelector('main[data-page]')?.getAttribute('data-page');
/** The page the address bar names. */
export const in_bar = () => location.pathname.slice(ROOT.length);

/** The router's own steps back landed up to `returns` (each goes out behind the visitor's steps
 *  already in the browser's line, so those landed first), and the browser is back on the page on
 *  screen, at its address, with the router on its entry, and stays there while any step still in
 *  the browser's line lands. */
export async function back_on(
	r: SpaRouter,
	seen: Seen,
	page: string,
	returns: number
): Promise<void> {
	await expect.poll(() => Math.min(seen.returns, returns)).toBe(returns);
	const now = () => `${in_bar()} ${on_screen()} ${r.nav.$kind} ${seen.place}`;
	await expect.poll(now).toBe(`${page} ${page} idle on`);
	for (let i = 0; i < 20; i++) await new Promise((done) => setTimeout(done, 10));
	expect(now()).toBe(`${page} ${page} idle on`);
}
