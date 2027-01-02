/**
 * THE PAGE SHEETS RIG: the real router navigation (src/runtime/router-nav.ts: the build's wait for
 * the page restorer and the commit's head merge) and the real restorer (rewrite's restore.ts) driven
 * along the design PageSheets (internal/formal/designs/PageSheets.tla) by a real `SpaRouter`, one
 * step at a time, over every step of its graph at the rig's sizes, and compared with the design
 * after each (internal/notes/FORMAL.md, "Rigs: the code walked along a design").
 *
 * Each walk starts a router of its own on its first page, as the runtime starts it, under a path of
 * the walk's own, with page sheets keyed by the walk (so nothing an earlier walk left or the
 * restorer kept is this walk's). Each page lists one page sheet (`<style data-og-head>`), in its head
 * or, on odd walks, inline in its body (the restorer moves it into the head), and one element whose
 * shadow root names that sheet. The first page is restored by the real restorer, as its inline
 * script restores it. The visitor's steps are real: a click on a link to the other page; the app's
 * `goto` to the page on screen calls the navigation off. A deferred region's sheet is
 * lifted by the real restorer from an answer's markup put in the page. The world's steps are the
 * rig's: each page fetch is held until the design answers it; the page's restorer
 * (`__og_restore_ready`) is in, or loading until the design lands it (the real restorer) or fails it
 * (a load that settles with no restorer, or, on odd walks, rejects); the restorer wait's timer (a
 * timer of `RESTORER_WAIT_MS`) is held and fired at the design's step; the build is held at its task
 * yield until the design's commit. The browser's load of a page given to it is counted, and the
 * page stays.
 *
 * What it compares, after each step: the page on screen and the address, the navigation machine's
 * state, the page fetches out, the restorer waits' timers pending, the builds held, the pages given
 * to the browser, each page sheet's copies in the page's head and how many of them the page owns,
 * and whether the element on screen has its sheet. Expected values are the design's.
 */
import { vi } from 'vitest';
import { scope, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { say_took, tick, type Plan, type State } from './formal-rig-plans.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { L_MORPH, L_YIELD_TASK } from '../../src/runtime/boot-link-index.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { RESTORER_WAIT_MS } from '../../src/runtime/router-nav.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import { restore, restore_adopt, type RestorerGlobals } from '../../../rewrite/src/restore.ts';

export const NAME = 'PageSheets';

/** How long a signal the design waits for may take to come before the walk fails. */
const FAIL_AFTER_MS = 5000;

let root = '/formal-sheets/page';
let walk_no = 0;
const path_of = (page: string) => `${root}/${page}`;
const page_of = (url: URL) =>
	url.pathname.startsWith(`${root}/`) ? url.pathname.slice(root.length + 1) : `?${url.href}`;
const key_of = (page: string) => `page.w${walk_no}-${page}`;
const sheet_of = (page: string) =>
	`<style data-og-head="${key_of(page)}">.w${walk_no}-${page}{color:rgb(1, 2, 3)}</style>`;
const element_of = (page: string) =>
	`<x-sheet og-h="0" og-shadow="${key_of(page)}"><b>t</b><slot><i og-c="0.0">a</i></slot></x-sheet>`;
const inline = () => walk_no % 2 === 1;
const body_of = (page: string, with_sheet: boolean) =>
	`<main data-page="${page}">${with_sheet ? sheet_of(page) : ''}${element_of(page)}</main>`;
const page_html = (page: string) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"><title>${page}</title>${inline() ? '' : sheet_of(page)}</head><body>${body_of(page, inline())}</body></html>`;
const html = (body: string) =>
	new Response(body, {
		status: 200,
		headers: { 'content-type': 'text/html', 'cache-control': 'no-store' }
	});

type Nav = { phase: string; to: string };
type Copies = { page: number; hole: number; early: number };
type Last = { kind: string; sheet: string };
const nav_of = (s: State) => s.nav as Nav;
const last_of = (s: State) => s.last as Last;
const live_of = (s: State) => s.live as Record<string, Copies>;

/** A page fetch the code asked for, held until the rig answers it. */
type Fetch = { page: string; answer: (res: Response) => void; done: boolean };

/** The restorer wait's timer, held until the design fires it. */
type Timer = { fn: () => void; done: boolean };

const g = window as RestorerGlobals;
let fetches: Fetch[] = [];
let timers: Timer[] = [];
let yields: Array<() => void> = [];
let given: string[] = [];
let asked: Array<() => void> = [];
let said: unknown[][] = [];
let uncaught: unknown[] = [];
let stray_clicks: string[] = [];
let setup: Scope = scope();
let settle_restorer: (landed: boolean) => void = () => {};

/** Waits until `ok()` holds, a task at a time; null once it does, or what never came. */
async function until(ok: () => boolean, what: string): Promise<string | null> {
	const t0 = performance.now();
	while (!ok()) {
		if (performance.now() - t0 > FAIL_AFTER_MS) return `the code never ${what}`;
		await new Promise<void>((r) => {
			asked.push(r);
			setTimeout(r, 1);
		});
	}
	return null;
}

/** The page's restorer, in: the real one, as its inline script sets it. */
function restorer_in(): void {
	g.__og_restore = (r, lite, count) => restore(r as Document, lite, count);
	g.__og_restore_adopt = () => restore_adopt();
}

/** The page's restorer, still loading: `__og_restore_ready` settles once the design lands it or
 *  fails it. */
function restorer_loading(): void {
	delete g.__og_restore;
	delete g.__og_restore_adopt;
	g.__og_restore_ready = new Promise<void>((resolve, reject) => {
		settle_restorer = (landed) => {
			if (landed) {
				restorer_in();
				resolve();
			} else if (inline()) reject(new Error('the restorer chunk failed'));
			else resolve();
		};
	});
	g.__og_restore_ready.then(undefined, () => {});
}

function forget_restorer(): void {
	delete g.__og_restore;
	delete g.__og_restore_adopt;
	delete g.__og_restore_ready;
	delete g.__og_sheets;
	settle_restorer = () => {};
}

/** Serves the code's page fetches through the rig's gate, holds each build at its task yield and
 *  the restorer wait's timer, turns the morph off, and hears the code's words. */
export function rig_setup(): void {
	setup = scope();
	const link = link_boot();
	init(link);
	patch(setup, link, L_MORPH, () => null);
	patch(
		setup,
		link,
		L_YIELD_TASK,
		() => () =>
			new Promise<void>((r) => {
				yields.push(r);
				for (const w of asked.splice(0)) w();
			})
	);
	patch(
		setup,
		window,
		'setTimeout',
		(set) =>
			((fn: () => void, ms?: number, ...rest: unknown[]) => {
				if (ms !== RESTORER_WAIT_MS) return set(fn, ms, ...rest);
				const t: Timer = { fn, done: false };
				timers.push(t);
				for (const w of asked.splice(0)) w();
				return t;
			}) as never
	);
	for (const clear of ['clearTimeout', 'clearInterval'] as const)
		patch(
			setup,
			window,
			clear,
			(original) =>
				((t: unknown) => {
					const held = timers.find((x) => x === t);
					if (held !== undefined) held.done = true;
					else original(t as number);
				}) as never
		);
	patch(setup, window, 'fetch', () => (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input instanceof Request ? input.url : input), location.href);
		const signal = init?.signal ?? undefined;
		return new Promise<Response>((resolve, reject) => {
			const f: Fetch = {
				page: page_of(url),
				answer: (res) => {
					f.done = true;
					resolve(res);
				},
				done: false
			};
			signal?.addEventListener('abort', () => {
				if (f.done) return;
				f.done = true;
				reject(new DOMException('The fetch was aborted', 'AbortError'));
			});
			fetches.push(f);
			for (const r of asked.splice(0)) r();
		});
	});
	patch(
		setup,
		console,
		'warn',
		() =>
			(...args: unknown[]) =>
				void said.push(['warn', ...args])
	);
	patch(
		setup,
		console,
		'error',
		() =>
			(...args: unknown[]) =>
				void said.push(['error', ...args])
	);
	const heard = (e: ErrorEvent | PromiseRejectionEvent) => {
		uncaught.push('reason' in e ? e.reason : (e.error ?? e.message));
		e.preventDefault();
	};
	addEventListener('error', heard);
	addEventListener('unhandledrejection', heard);
	setup.defer(() => {
		removeEventListener('error', heard);
		removeEventListener('unhandledrejection', heard);
	});
	// @why a click on a link nobody prevents loads its page over the test's own document (test: test/browser/formal-page-sheets-forks.test.ts › the real page sheets take every step of the design PageSheets at the rig’s sizes, compared with the design after each)
	const left_to_browser = (event: Event) => {
		if (event.defaultPrevented) return;
		event.preventDefault();
		stray_clicks.push((event.target as HTMLAnchorElement).href ?? '?');
	};
	addEventListener('click', left_to_browser);
	setup.defer(() => removeEventListener('click', left_to_browser));
	const home = location.href;
	setup.defer(() => {
		history.replaceState(null, '', home);
		forget_restorer();
	});
}

export function rig_teardown(): void {
	setup.close();
	vi.restoreAllMocks();
}

/** A router of the walk's own, on `page` (its sheet in the head, its element restored), started as
 *  the runtime starts it; its listeners go with `walk`. */
function start_router(page: string, walk: Scope): SpaRouter {
	history.replaceState(null, '', path_of(page));
	for (const n of document.head.querySelectorAll('[data-og-head]')) n.remove();
	document.body.innerHTML = body_of(page, false);
	document.head.insertAdjacentHTML('beforeend', sheet_of(page));
	if (!document.querySelector('meta[name="ogygia-router"]')) {
		const marker = document.createElement('meta');
		marker.name = 'ogygia-router';
		marker.content = 'plain';
		document.head.append(marker);
		walk.defer(() => marker.remove());
	}
	walk.defer(() => {
		for (const n of document.head.querySelectorAll('[data-og-head]')) n.remove();
	});
	runtime_session.adopt_document_head();
	restore(document);
	prepare_spa_document();
	const r = new SpaRouter();
	r.bust_page_cache();
	vi.spyOn(r, 'reload').mockImplementation(() => void said.push(['reload']));
	vi.spyOn(r, 'load_document').mockImplementation((url) => void given.push(page_of(url)));
	const added: Array<[EventTarget, string, EventListenerOrEventListenerObject | null, unknown]> =
		[];
	const hearing = scope();
	for (const target of [window, document] as EventTarget[])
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
	if (!added.some(([target, type]) => target === window && type === 'popstate'))
		throw new Error(`formal rig: the router did not start (${added.length} listeners)`);
	walk.defer(() => {
		for (const [target, type, fn, options] of added)
			target.removeEventListener(type, fn, options as EventListenerOptions);
	});
	return r;
}

/** Clicks a link to `page`, as a visitor's click reaches the document. */
function click(page: string): void {
	const a = document.createElement('a');
	a.href = path_of(page);
	document.body.append(a);
	try {
		a.click();
	} finally {
		a.remove();
	}
}

/** A deferred region's answer that carries page `page`'s sheet, put in the page and restored. */
function hole(page: string): void {
	const answer = document.createElement('div');
	answer.innerHTML = sheet_of(page);
	(document.querySelector('main') ?? document.body).append(answer);
	restore(answer);
}

const copies = (k: Copies) => k.page + k.hole + k.early;

/** What the design says the code shows in `s`. */
function wanted(s: State, pages: readonly string[]) {
	const nav = nav_of(s);
	const live = live_of(s);
	return {
		screen: s.screen as string,
		address: s.screen as string,
		nav: nav.phase === 'idle' ? 'idle' : 'loading',
		fetching: nav.phase === 'fetch' ? [nav.to] : [],
		waiting: nav.phase === 'wait' ? 1 : 0,
		held: nav.phase === 'built' ? 1 : 0,
		given: s.given === 'none' ? [] : [s.given as string],
		sheets: pages.map((p) => `${p}: ${copies(live[p]!)} owned ${live[p]!.page}`),
		styled: s.styled as boolean
	};
}

/** What the code shows. */
function seen(r: SpaRouter, pages: readonly string[]) {
	const owned = runtime_session.page_head;
	const el = document.querySelector('main[data-page] x-sheet');
	return {
		screen: document.querySelector('main[data-page]')?.getAttribute('data-page') ?? null,
		address: page_of(new URL(location.href)),
		nav: (r.nav.now as { kind: string }).kind,
		fetching: fetches.filter((f) => !f.done).map((f) => f.page),
		waiting: timers.filter((t) => !t.done).length,
		held: yields.length,
		given: [...given],
		sheets: pages.map((p) => {
			const all = Array.from(document.head.querySelectorAll(`style[data-og-head="${key_of(p)}"]`));
			return `${p}: ${all.length} owned ${all.filter((n) => owned.has(n)).length}`;
		}),
		styled: (el?.shadowRoot?.adoptedStyleSheets.length ?? 0) > 0
	};
}

/** Walks one walk of `plan`; what differed, or null. */
async function walk(plan: Plan, path: number[], w: number): Promise<string | null> {
	const S = (i: number) => plan.states[path[i]!]!;
	const pages = Object.keys(live_of(S(0))).sort();
	const walk_scope = scope();
	walk_no = w;
	root = `/formal-sheets/w${w}`;
	fetches = [];
	timers = [];
	yields = [];
	given = [];
	said = [];
	uncaught = [];
	stray_clicks = [];
	forget_restorer();
	if (S(0).restorer === 'in') restorer_in();
	else restorer_loading();
	const r = start_router(S(0).screen as string, walk_scope);
	const label = (i: number) =>
		i === 0 ? `walk ${w}, its start` : `walk ${w}, step ${i} (${last_of(S(i)).kind})`;
	const compare = (i: number): string | null => {
		if (stray_clicks.length > 0)
			return `${label(i)}: the router left a click on ${stray_clicks.join(', ')} to the browser`;
		if (said.length > 0) return `${label(i)}: the code said ${JSON.stringify(said)}`;
		if (uncaught.length > 0) return `${label(i)}: uncaught ${String(uncaught[0])}`;
		const got = seen(r, pages);
		const want = wanted(S(i), pages);
		return JSON.stringify(got) === JSON.stringify(want)
			? null
			: `${label(i)}: the code shows ${JSON.stringify(got)}, the design ${JSON.stringify(want)}`;
	};
	const result = await steps().then(
		(differed) => ({ differed }),
		(error: unknown) => ({ error })
	);
	walk_scope.close();
	for (const f of fetches) if (!f.done) f.answer(new Response(null, { status: 204 }));
	for (const go of yields.splice(0)) go();
	await tick();
	const left = await until(
		() => (r.nav.now as { kind: string }).kind === 'idle',
		'ended its navigation'
	);
	for (const t of timers.splice(0)) if (!t.done) t.fn();
	forget_restorer();
	if (left !== null) throw new Error(`formal rig: walk ${w}, once it ended: ${left}`);
	if ('error' in result) throw result.error;
	return result.differed;

	/** Waits for where the design's next phase puts the navigation. */
	function reaches(t: State, before: { given: number }): Promise<string | null> {
		const nav = nav_of(t);
		if (t.given !== 'none' && given.length === before.given)
			return until(() => given.length > before.given, `gave ${t.given as string} to the browser`);
		if (nav.phase === 'built') return until(() => yields.length > 0, `built ${nav.to}`);
		if (nav.phase === 'wait')
			return until(() => timers.some((x) => !x.done), `waited for the restorer`);
		return until(() => (r.nav.now as { kind: string }).kind === 'idle', 'ended its navigation');
	}

	async function steps(): Promise<string | null> {
		const d0 = compare(0);
		if (d0 !== null) return d0;
		for (let i = 1; i < path.length; i++) {
			const s = S(i - 1);
			const t = S(i);
			const before = { given: given.length };
			let found: string | null = null;
			switch (last_of(t).kind) {
				case 'click': {
					const n = fetches.length;
					click(nav_of(t).to);
					found = await until(() => fetches.length > n, `fetched ${nav_of(t).to}`);
					break;
				}
				case 'cancel': {
					void r.goto(path_of(s.screen as string));
					for (const go of yields.splice(0)) go();
					found = await until(
						() => (r.nav.now as { kind: string }).kind === 'idle',
						'called its navigation off'
					);
					break;
				}
				case 'hole':
					hole(last_of(t).sheet);
					break;
				case 'answer': {
					const f = fetches.find((x) => !x.done);
					if (f === undefined) {
						found = 'no page fetch is out';
						break;
					}
					f.answer(html(page_html(f.page)));
					found = await reaches(t, before);
					break;
				}
				case 'lands':
				case 'fails':
					settle_restorer(last_of(t).kind === 'lands');
					found = nav_of(s).phase === 'wait' ? await reaches(t, before) : null;
					break;
				case 'timeout': {
					const due = timers.filter((x) => !x.done);
					if (due.length === 0) {
						found = 'no restorer wait timer is pending';
						break;
					}
					for (const x of due) {
						x.done = true;
						x.fn();
					}
					found = await reaches(t, before);
					break;
				}
				case 'commit': {
					const go = yields.shift();
					if (go === undefined) {
						found = 'no build is held';
						break;
					}
					go();
					found = await until(
						() => (r.nav.now as { kind: string }).kind === 'idle',
						`took ${nav_of(s).to} in`
					);
					break;
				}
				default:
					throw new Error(`formal rig: no step ${last_of(t).kind} (from ${JSON.stringify(s)})`);
			}
			if (found !== null) return `${label(i)}: ${found}`;
			await tick();
			const d = compare(i);
			if (d !== null) return d;
		}
		await tick();
		await tick();
		return compare(path.length - 1);
	}
}

let walked = 0;

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const from = walked;
	walked += plan.walks.length;
	const took: number[] = [];
	const step_counts: number[] = [];
	try {
		for (const [n, path] of plan.walks.entries()) {
			const t0 = performance.now();
			const d = await walk(plan, path, from + n);
			took.push(performance.now() - t0);
			step_counts.push(path.length - 1);
			if (d !== null) {
				const steps = path.slice(1).map((s, i) => `  ${i + 1}. ${last_of(plan.states[s]!).kind}`);
				out.push([d, 'the walk:', ...steps].join('\n'));
				if (stop_at_first) break;
			}
		}
	} finally {
		await say_took(took, step_counts);
	}
	return out;
}
