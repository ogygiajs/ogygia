/**
 * THE HISTORY RIG: the real SPA router (src/runtime/router.ts, router-nav.ts) driven along the
 * design History (internal/formal/designs/History.tla), one step at a time, over every step of its
 * graph at the rig's sizes, and compared with the design after each (internal/notes/FORMAL.md,
 * "Rigs: the code walked along a design").
 *
 * Each walk starts a router of its own on its first page, started as the runtime starts it (its
 * click and popstate listeners, taken off again once the walk ends). The visitor's steps are real: a
 * click on a link to a page, a click on a link to a fragment (`#missing`, which no element has, and
 * `#there`, which one has: the browser follows that one itself), `history.back()` and
 * `history.forward()`. The app's step is the app's own call, `history.replaceState({ app: 1 }, '',
 * page)`. A navigation is walked whole: each page fetch is answered at once with a page that asks
 * for no view transition, and the step ends once the router is idle again.
 *
 * What it compares, after each step: the page on screen, the address bar's page and fragment, the
 * entry's mark (the router's id) and the app's own state on it, whether the router's entry of the
 * page on screen is the one the browser is on, the pages fetched in the step, and the navigation
 * machine's state. The design's entries are each held to one id of the code's, read as the code
 * marks it and held to it from then on. Every wait is on a signal (a popstate heard, the router
 * idle); none times a download.
 */
import { vi } from 'vitest';
import { scope, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { say_took, tick, type Plan, type State } from './formal-rig-plans.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';

export const NAME = 'History';

/** How long a step may take to settle before the walk fails (a step that settles waits only until
 *  it does: the first click loads the navigation code). */
const FAIL_AFTER_MS = 5000;
const ROOT = '/formal-history/';
const path_of = (page: string) => `${ROOT}${page}`;
const page_of = (path: string) => (path.startsWith(ROOT) ? path.slice(ROOT.length) : `?${path}`);
const body_of = (page: string) => `<main data-page="${page}">${page}<p id="there">there</p></main>`;
const html_of = (page: string) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"><title>${page}</title></head><body>${body_of(page)}</body></html>`;

type Entry = { addr: string; frag: string; e: number; mark: boolean; app: string; shows: string };
type Last = { kind: string; fetched: string; landed: string };
const hist_of = (s: State) => s.hist as Entry[];
const last_of = (s: State) => s.last as Last;

let fetched: string[] = [];
let said: unknown[][] = [];
let stray_clicks: string[] = [];
let uncaught: unknown[] = [];
let pops = 0;
let setup: Scope = scope();

/** Answers the router's page fetches at once, and hears what the code says. */
export function rig_setup(): void {
	setup = scope();
	init(link_boot());
	patch(setup, window, 'fetch', () => (input: RequestInfo | URL) => {
		const url = new URL(String(input instanceof Request ? input.url : input), location.href);
		const page = page_of(url.pathname);
		fetched.push(page);
		return Promise.resolve(
			new Response(html_of(page), {
				headers: { 'content-type': 'text/html', 'cache-control': 'no-store' }
			})
		);
	});
	for (const level of ['error', 'warn'] as const)
		patch(
			setup,
			console,
			level,
			() =>
				(...args: unknown[]) =>
					void said.push([level, ...args])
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
	const left_to_browser = (event: Event) => {
		const a = event.target as HTMLAnchorElement;
		if (event.defaultPrevented || a.hasAttribute('data-rig-browser')) return;
		event.preventDefault();
		stray_clicks.push(a.getAttribute('href') ?? '?');
	};
	addEventListener('click', left_to_browser);
	setup.defer(() => removeEventListener('click', left_to_browser));
	const home = location.href;
	setup.defer(() => history.replaceState(null, '', home));
}

export function rig_teardown(): void {
	setup.close();
	vi.restoreAllMocks();
}

/** A router of the walk's own, on `page`, started as the runtime starts it; its listeners go with
 *  `walk`. */
function start_router(page: string, walk: Scope): SpaRouter {
	history.replaceState(null, '', path_of(page));
	document.body.innerHTML = body_of(page);
	if (!document.querySelector('meta[name="ogygia-router"]')) {
		const meta = document.createElement('meta');
		meta.name = 'ogygia-router';
		document.head.append(meta);
		walk.defer(() => meta.remove());
	}
	runtime_session.adopt_document_head();
	prepare_spa_document();
	const r = new SpaRouter();
	r.bust_page_cache();
	vi.spyOn(r, 'load_document').mockImplementation((url, how) => {
		said.push(['handed off', `${page_of(url.pathname)} ${how}`]);
	});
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
					const heard =
						type === 'popstate' && typeof fn === 'function'
							? (event: Event) => {
									try {
										fn(event);
									} finally {
										pops++;
									}
								}
							: fn;
					added.push([this, type, heard, options]);
					return add.call(this, type, heard, options);
				}
		);
	try {
		r.start();
	} finally {
		hearing.close();
	}
	if (!added.some(([target, type]) => target === window && type === 'popstate'))
		throw new Error('formal rig: the router did not start');
	walk.defer(() => {
		for (const [target, type, fn, options] of added)
			target.removeEventListener(type, fn, options as EventListenerOptions);
	});
	return r;
}

/** Clicks a link to `href`, as a visitor's click reaches the document. */
function click(href: string, browser: boolean): void {
	const a = document.createElement('a');
	a.href = href;
	if (browser) a.setAttribute('data-rig-browser', '');
	document.body.append(a);
	try {
		a.click();
	} finally {
		a.remove();
	}
}

/** The code's mark on the entry the browser is on, and the app's own state there. */
function state_now(): { mark: string | null; app: unknown } {
	const s = history.state as { ogygia?: unknown; app?: unknown } | null;
	return {
		mark: typeof s?.ogygia === 'string' ? s.ogygia : null,
		app: s?.app ?? null
	};
}

/** What the code shows. */
function seen(r: SpaRouter) {
	const { mark, app } = state_now();
	return {
		screen: document.querySelector('main[data-page]')?.getAttribute('data-page') ?? null,
		address: `${page_of(location.pathname)}${location.hash}`,
		mark,
		app,
		on_its_entry: mark === null ? null : r.history.current.id === mark,
		fetched: [...fetched],
		nav: r.nav.$kind
	};
}

/** What the design says the code shows in `s`, with the code's ids of its entries. */
function wanted(s: State, ids: Map<number, string>) {
	const hist = hist_of(s);
	const at = s.at as number;
	const x = hist[at - 1]!;
	const last = last_of(s);
	return {
		screen: s.screen as string,
		address: `${x.addr}${x.frag === '' ? '' : `#${x.frag}`}`,
		mark: x.mark ? (ids.get(x.e) ?? `the id of entry ${x.e}`) : null,
		app: x.app === 'kept' ? 1 : null,
		on_its_entry: x.mark ? x.e === (s.cur as number) : null,
		fetched: last.fetched === '' ? [] : [last.fetched],
		nav: 'idle'
	};
}

/** A step from `s` to `t`, in words. */
function describe(s: State, t: State): string {
	const last = last_of(t);
	const at = hist_of(t)[(t.at as number) - 1]!;
	switch (last.kind) {
		case 'link':
			return `a link to ${last.fetched}`;
		case 'missing':
		case 'there':
			return `a link to #${last.kind}`;
		case 'replace':
			return `the app's replaceState to ${at.addr}`;
		case 'back':
		case 'forward':
			return `${last.kind === 'back' ? 'Back' : 'Forward'} to ${at.addr}${at.frag === '' ? '' : `#${at.frag}`} (${last.landed})`;
		default:
			return `${last.kind} (${JSON.stringify(s.at)})`;
	}
}

/** Lets the router finish what the step started: until it is idle, then a few tasks more. */
async function settle(r: SpaRouter, pops_before: number, popped: boolean): Promise<string | null> {
	const give_up = performance.now() + FAIL_AFTER_MS;
	while (performance.now() < give_up) {
		if ((!popped || pops > pops_before) && r.nav.$kind === 'idle') {
			await tick();
			await tick();
			if (r.nav.$kind === 'idle') return null;
		}
		await tick();
	}
	return popped && pops === pops_before
		? 'the router never heard the popstate'
		: `the router is still ${r.nav.$kind}`;
}

/** Walks one walk of `plan`; what differed, or null. */
async function walk(plan: Plan, path: number[], w: number): Promise<string | null> {
	const S = (i: number) => plan.states[path[i]!]!;
	const walk_scope = scope();
	said = [];
	stray_clicks = [];
	uncaught = [];
	fetched = [];
	const first = hist_of(S(0))[0]!;
	const r = start_router(first.addr, walk_scope);
	const ids = new Map<number, string>();
	const label = (i: number) =>
		i === 0 ? `walk ${w}, its start` : `walk ${w}, step ${i} (${describe(S(i - 1), S(i))})`;
	const compare = (i: number): string | null => {
		if (stray_clicks.length > 0)
			return `${label(i)}: the router left a click on ${stray_clicks.join(', ')} to the browser`;
		if (said.length > 0) return `${label(i)}: the code said ${JSON.stringify(said)}`;
		if (uncaught.length > 0) return `${label(i)}: uncaught ${String(uncaught[0])}`;
		const got = seen(r);
		const x = hist_of(S(i))[(S(i).at as number) - 1]!;
		if (x.mark && got.mark !== null && !ids.has(x.e)) {
			if ([...ids.values()].includes(got.mark))
				return `${label(i)}: the code marks entry ${x.e} with ${got.mark}, the id of another entry`;
			ids.set(x.e, got.mark);
		}
		const want = wanted(S(i), ids);
		return JSON.stringify(got) === JSON.stringify(want)
			? null
			: `${label(i)}: the code shows ${JSON.stringify(got)}, the design ${JSON.stringify(want)}`;
	};
	try {
		const d0 = compare(0);
		if (d0 !== null) return d0;
		for (let i = 1; i < path.length; i++) {
			const t = S(i);
			const last = last_of(t);
			const at = hist_of(t)[(t.at as number) - 1]!;
			fetched = [];
			const before = pops;
			let popped = false;
			switch (last.kind) {
				case 'link':
					click(path_of(last.fetched), false);
					break;
				case 'missing':
					click('#missing', false);
					break;
				case 'there':
					popped = true;
					click('#there', true);
					break;
				case 'replace':
					history.replaceState({ app: 1 }, '', path_of(at.addr));
					break;
				case 'back':
					popped = true;
					history.back();
					break;
				case 'forward':
					popped = true;
					history.forward();
					break;
				default:
					throw new Error(`formal rig: no step ${last.kind}`);
			}
			const stuck = await settle(r, before, popped);
			if (stuck !== null) return `${label(i)}: ${stuck}`;
			const d = compare(i);
			if (d !== null) return d;
		}
		return null;
	} finally {
		walk_scope.close();
		await tick();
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
				const steps = path
					.slice(1)
					.map((s, i) => `  ${i + 1}. ${describe(plan.states[path[i]!]!, plan.states[s]!)}`);
				out.push([d, 'the walk:', ...steps].join('\n'));
				if (stop_at_first) break;
			}
		}
	} finally {
		await say_took(took, step_counts);
	}
	return out;
}
