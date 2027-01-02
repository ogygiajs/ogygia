/**
 * THE HISTORY PLACE RIG: the real SPA router (src/runtime/router.ts: RouterHistory's place, landed,
 * arrive, refuse, and SpaRouter.on_pop) driven along the design HistoryPlace
 * (internal/formal/designs/HistoryPlace.tla), one step at a time, over every step of its graph at
 * the rig's sizes, and compared with the design after each (internal/notes/FORMAL.md, "Rigs: the
 * code walked along a design").
 *
 * Each walk starts a router of its own on its first page, started as the runtime starts it (its
 * click and popstate listeners, taken off again once the walk ends), with a `beforeNavigate` guard
 * of the rig's that cancels every Back and Forward or lets each through, as the design's guard
 * does. The visitor's click is a click on a link to a new page; the app's steps are its own calls,
 * `history.pushState({ app: 1 }, '', page)`, `history.pushState({ ...history.state, app: 1 }, '',
 * page)` (the entry's state copied, the router's id with it) and
 * `history.replaceState({ app: 1 }, '')`. The
 * browser's line of steps is the rig's: a Back or Forward the visitor presses, and each
 * `navigation.traverseTo` the router calls (held, never run at once, with the `info` it was asked
 * with), wait in it in the order they were asked for, and each is run by the real `history.go` or
 * `navigation.traverseTo` when the design's browser takes it, so the `navigate` event and the
 * popstate it fires are the browser's own, with the Navigation API's key of the entry it lands on.
 * A Back or Forward the design says goes nowhere (past either end of the walk's entries) is dropped
 * unrun; a step of the router's that goes nowhere is run, so the browser settles it. A
 * page fetch is answered at once with a page that asks for no view transition, and each step ends
 * once the router is idle again.
 *
 * What it compares, after each step: the page on screen, the address bar's page, the router's mark
 * on the entry the browser is on, the router's entry of the page on screen (read only while that
 * mark names the entry the browser is on, as reading it elsewhere, with no mark or with one the app
 * copied from another entry, would take the entry over), the router's place (heard
 * through `observe()`: its kind, its entries and its step), the line of steps, how many times the
 * guard was asked and the page was left (`leave`) in the step, the pages fetched in it, and the
 * navigation machine's state. The design's entries are each held to one id of the code's, read
 * as the code marks it and held to it from then on. Every wait is on a signal (a popstate heard,
 * the router idle); none times a download.
 */
import { vi } from 'vitest';
import { observe, scope, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { say_took, tick, type Plan, type State } from './formal-rig-plans.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter, type HistoryEntry } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';

export const NAME = 'HistoryPlace';

/** How long a step may take to settle before the walk fails (the first click loads the
 *  navigation code). */
const FAIL_AFTER_MS = 5000;
const ROOT = '/formal-history-place/';
const path_of = (n: number) => `${ROOT}p${n}`;
const page_of = (path: string) => (path.startsWith(ROOT) ? path.slice(ROOT.length) : `?${path}`);
const body_of = (page: string) => `<main data-page="${page}">${page}</main>`;
const html_of = (page: string) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"><title>${page}</title></head><body>${body_of(page)}</body></html>`;

type Entry = { n: number; e: number; id: number; was: number };
type RouterEntry = { line: number; index: number; key: number };
type Place = { kind: string; at: number; pos: number; to: number };
type Step = { by: number; to: number; who: string };
/** A step in the rig's line: a Back or Forward of the visitor's, or the router's held step to the
 *  entry with `key` (at address `page` when it was asked for), run by `run`. */
type Held =
	| { who: 'visitor'; by: number }
	| { who: 'router'; key: string; page: string; run: () => Promise<unknown> };
type Last = {
	kind: string;
	who: string;
	own: boolean;
	asked: boolean;
	left: boolean;
	fetched: number;
};
const hist_of = (s: State) => s.hist as Entry[];
const last_of = (s: State) => s.last as Last;
const line_of = (s: State) => s.line as Step[];

type CodePlace = {
	kind: string;
	at?: HistoryEntry;
	pos?: HistoryEntry;
	by?: HistoryEntry | number;
};

let fetched: string[] = [];
let said: unknown[][] = [];
let stray_clicks: string[] = [];
let uncaught: unknown[] = [];
let pops = 0;
let line: Held[] = [];
let guard = 'cancels';
let asked = 0;
let left = 0;
let place: CodePlace = { kind: 'none' };
let setup: Scope = scope();

/** Answers the router's page fetches at once, holds the router's `navigation.traverseTo`, and
 *  hears what the code says and where its place moves. */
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
	patch(setup, navigation, 'traverseTo', (go) => (key, options) => {
		const committed = Promise.withResolvers<NavigationHistoryEntry>();
		const finished = Promise.withResolvers<NavigationHistoryEntry>();
		const url = navigation.entries().find((e) => e.key === key)?.url;
		line.push({
			who: 'router',
			key,
			page: url ? page_of(new URL(url).pathname) : '?',
			run: () => {
				const step = go.call(navigation, key, options) as Required<NavigationResult>;
				step.committed.then(committed.resolve, committed.reject);
				step.finished.then(finished.resolve, finished.reject);
				return Promise.allSettled([step.committed, step.finished]);
			}
		});
		return { committed: committed.promise, finished: finished.promise };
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
		if (event.defaultPrevented) return;
		event.preventDefault();
		stray_clicks.push(a.getAttribute('href') ?? '?');
	};
	addEventListener('click', left_to_browser);
	setup.defer(() => removeEventListener('click', left_to_browser));
	setup.defer(
		observe((name, _from, next) => {
			if (name === 'history place' && next) place = next as unknown as CodePlace;
		})
	);
	const home = location.href;
	setup.defer(() => history.replaceState(null, '', home));
}

export function rig_teardown(): void {
	setup.close();
	vi.restoreAllMocks();
}

/** A router of the walk's own, on page 1, started as the runtime starts it, with the rig's guard;
 *  its listeners go with `walk`. */
function start_router(walk: Scope): SpaRouter {
	history.replaceState(null, '', path_of(1));
	document.body.innerHTML = body_of('p1');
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
	const leave = r.history.leave.bind(r.history);
	r.history.leave = () => {
		left++;
		leave();
	};
	r.beforeNavigate((nav) => {
		if (nav.type !== 'popstate') return;
		asked++;
		if (guard === 'cancels') nav.cancel();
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

/** The router's mark on the entry the browser is on. */
function mark_now(): string | null {
	const s = history.state as { ogygia?: unknown } | null;
	return typeof s?.ogygia === 'string' ? s.ogygia : null;
}

/** The design's entries, each held to one id of the code's from when it is met. */
class Ids {
	readonly #ids = new Map<number, string>();
	readonly #es = new Map<string, number>();
	/** Holds design entry `e` to the code's `id`: what differs, or null. */
	bind(e: number, id: string): string | null {
		const had = this.#ids.get(e);
		if (had !== undefined) return null;
		const other = this.#es.get(id);
		if (other !== undefined)
			return `the code gives entry ${e} the id ${id}, which is the id of entry ${other}`;
		this.#ids.set(e, id);
		this.#es.set(id, e);
		return null;
	}
	of(e: number): string {
		return this.#ids.get(e) ?? `the id of entry ${e}`;
	}
}

/** The id of the router's entry of the page on screen, read as `current` reads it, while the mark
 *  on the entry the browser is on names it; null otherwise (no mark, or one the app copied from
 *  another entry, #2887), where the read would take the entry over. */
function current_id(r: SpaRouter): string | null {
	const found = r.history.find(history.state);
	return found === null || found === 'foreign' ? null : r.history.current.id;
}

const place_of = (p: CodePlace) => ({
	kind: p.kind,
	at: p.at?.id ?? null,
	pos: p.kind === 'on' ? null : (p.pos?.id ?? null),
	to: p.kind === 'returning' && typeof p.by === 'object' ? p.by.id : null
});

const step_of = (s: Held) => (s.who === 'router' ? `router ${s.page}` : `visitor ${s.by}`);

/** What the code shows. */
function seen(r: SpaRouter) {
	const mark = mark_now();
	return {
		screen: document.querySelector('main[data-page]')?.getAttribute('data-page') ?? null,
		address: page_of(location.pathname),
		mark,
		current: current_id(r),
		place: place_of(place),
		line: line.map(step_of),
		asked,
		left,
		fetched: [...fetched],
		nav: r.nav.$kind
	};
}

/** What the design says the code shows in `s`, with the code's ids of its entries. */
function wanted(s: State, ids: Ids) {
	const x = hist_of(s)[(s.at as number) - 1]!;
	const p = s.place as Place;
	const last = last_of(s);
	const names = x.id !== 0 && (s.ents as RouterEntry[])[x.id - 1]!.key === x.n;
	return {
		screen: `p${s.screen as number}`,
		address: `p${x.n}`,
		mark: x.id === 0 ? null : ids.of(x.id),
		current: names ? ids.of(s.cur as number) : null,
		place: {
			kind: p.kind,
			at: ids.of(p.at),
			pos: p.kind === 'on' ? null : ids.of(p.pos),
			to: p.kind === 'returning' ? ids.of(p.to) : null
		},
		line: line_of(s).map((t) => (t.who === 'router' ? `router p${t.to}` : `visitor ${t.by}`)),
		asked: last.asked ? 1 : 0,
		left: last.left ? 1 : 0,
		fetched: last.fetched === 0 ? [] : [`p${last.fetched}`],
		nav: 'idle'
	};
}

/** A step from `s` to `t`, in words. */
function describe(s: State, t: State): string {
	const last = last_of(t);
	switch (last.kind) {
		case 'link':
			return `a link to p${last.fetched}`;
		case 'push':
			return `the app's pushState to p${hist_of(t)[(t.at as number) - 1]!.n}`;
		case 'push kept':
			return `the app's pushState to p${hist_of(t)[(t.at as number) - 1]!.n}, its state copied`;
		case 'replace':
			return "the app's replaceState";
		case 'guard':
			return `the guard ${t.guard as string}`;
		case 'press': {
			const by = line_of(t).at(-1)!.by;
			return `the visitor presses ${by < 0 ? 'Back' : 'Forward'}`;
		}
		case 'nowhere':
			return 'the browser takes a step that goes nowhere';
		case 'browse': {
			const head = line_of(s)[0]!;
			const to = hist_of(t)[(t.at as number) - 1]!;
			const what = head.who === 'router' ? `step to p${head.to}` : `step of ${head.by}`;
			return `the browser takes the ${head.who}'s ${what} onto p${to.n}${last.asked ? ' (the guard asked)' : ''}`;
		}
		default:
			return `${last.kind}`;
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
	line = [];
	asked = 0;
	left = 0;
	guard = S(0).guard as string;
	const r = start_router(walk_scope);
	const ids = new Ids();
	const label = (i: number) =>
		i === 0 ? `walk ${w}, its start` : `walk ${w}, step ${i} (${describe(S(i - 1), S(i))})`;
	const compare = (i: number): string | null => {
		if (stray_clicks.length > 0)
			return `${label(i)}: the router left a click on ${stray_clicks.join(', ')} to the browser`;
		if (said.length > 0) return `${label(i)}: the code said ${JSON.stringify(said)}`;
		if (uncaught.length > 0) return `${label(i)}: uncaught ${String(uncaught[0])}`;
		const s = S(i);
		const x = hist_of(s)[(s.at as number) - 1]!;
		const mark = mark_now();
		const binds: Array<[number, string | null | undefined]> = [
			[x.id, mark],
			[(s.place as Place).at, place.at?.id],
			[(s.place as Place).pos, place.kind === 'on' ? null : place.pos?.id]
		];
		for (const [e, id] of binds) {
			if (typeof id !== 'string' || e === 0) continue;
			const d = ids.bind(e, id);
			if (d !== null) return `${label(i)}: ${d}`;
		}
		const got = seen(r);
		const want = wanted(s, ids);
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
			fetched = [];
			asked = 0;
			left = 0;
			const before = pops;
			let popped = false;
			switch (last.kind) {
				case 'link':
					click(path_of(last.fetched));
					break;
				case 'push':
					history.pushState({ app: 1 }, '', path_of(hist_of(t)[(t.at as number) - 1]!.n));
					break;
				case 'push kept':
					history.pushState(
						{ ...(history.state as object | null), app: 1 },
						'',
						path_of(hist_of(t)[(t.at as number) - 1]!.n)
					);
					break;
				case 'replace':
					history.replaceState({ app: 1 }, '');
					break;
				case 'guard':
					guard = t.guard as string;
					break;
				case 'press':
					line.push({ by: line_of(t).at(-1)!.by, who: 'visitor' });
					break;
				case 'nowhere': {
					const head = line.shift();
					if (head?.who === 'router') await head.run();
					break;
				}
				case 'browse': {
					const head = line.shift();
					if (head === undefined) return `${label(i)}: the browser's line is empty`;
					popped = true;
					if (head.who === 'router') void head.run();
					else History.prototype.go.call(history, head.by);
					break;
				}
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
