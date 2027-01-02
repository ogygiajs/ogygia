/**
 * THE NAVIGATION RIG: the real SPA router (src/runtime/router.ts, router-nav.ts) driven along the
 * design Navigation (internal/formal/designs/Navigation.tla), one step at a time, over every step
 * of its graph at the rig's sizes, and compared with the design after each (internal/notes/
 * FORMAL.md, "Rigs: the code walked along a design").
 *
 * Each walk starts a router of its own on its first page, started as the runtime starts it (its
 * click and popstate listeners, taken off again once the walk ends). The visitor's steps are real:
 * a click on a link, a click a beforeNavigate guard cancels, `history.back()` and
 * `history.forward()` (the router hears the browser's popstate). The network's and the browser's
 * steps wait on a gate the rig opens: each page fetch is held until the design answers it (a page,
 * or a file the browser keeps the page for), and each view transition's update callback (the swap)
 * until the design runs it. A navigation the router hands off runs the real `hand_off` (its check
 * that the visit is still the newest, the visit ended, the choice of a new entry or the one it is
 * on); the one stand-in is its last call, the browser's document load (`load_document`):
 * `location` cannot be replaced, so the rig counts the load, with `assign` or `replace`, and the
 * browser keeps the page on screen, as it does for a download.
 *
 * What it compares, after each step: the page on screen, the address bar's page and its entry, the
 * router's entry of the page on screen, the navigation machine's state and address, the fetches
 * out, the swaps the browser has yet to run, and the hand-offs. Expected values are the design's;
 * the entries' ids are the code's own, each read once as its entry is written and held to it from
 * then on. Every wait is on a signal (a fetch asked for, a transition started, a hand-off, a
 * popstate); none times a download.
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

export const NAME = 'Navigation';

/** How long a signal the design waits for may take to come before the walk fails (a step that
 *  comes waits only until it does). */
const FAIL_AFTER_MS = 5000;
const ROOT = '/formal-nav/';
const path_of = (page: string) => `${ROOT}${page}`;
const page_of = (path: string) => (path.startsWith(ROOT) ? path.slice(ROOT.length) : `?${path}`);
const body_of = (page: string) => `<main data-page="${page}">${page}</main>`;
const html_of = (page: string) =>
	`<!doctype html><html><head><meta name="ogygia-router"><meta name="ogygia-csr" content="false"><title>${page}</title></head><body>${body_of(page)}</body></html>`;

type Nav = { kind: string; to: string; move: string; why: string; pop: number; handed: boolean };
type Last = { kind: string; t: string };
const nav_of = (s: State) => s.nav as Nav;
const last_of = (s: State) => s.last as Last;
const hist_of = (s: State) => s.hist as string[];

/** A page fetch the router asked for, held until the rig answers it. */
type Fetch = { page: string; answer: (res: Response) => void; done: boolean };
/** A view transition the router started, its update callback held until the rig runs it. */
type Swap = { run: () => Promise<void>; ran: boolean };

/** One thing the walk waits for, and the step it waits in. */
class Signal {
	#waiting: { what: string; resolve: () => void } | null = null;
	#seen = 0;
	/** The code did it. */
	heard(): void {
		this.#seen++;
		this.#waiting?.resolve();
	}
	/** Waits until the code does it once more than `before` times; null once it did, or what it
	 *  never did. */
	async after(before: number, what: string): Promise<string | null> {
		if (this.#seen > before) return null;
		const done = new Promise<void>((resolve) => (this.#waiting = { what, resolve }));
		let timer = 0;
		const late = new Promise<string>((resolve) => {
			timer = window.setTimeout(() => resolve(`the code never ${what}`), FAIL_AFTER_MS);
		});
		const out = await Promise.race([done.then(() => null), late]);
		clearTimeout(timer);
		this.#waiting = null;
		return out;
	}
	get seen(): number {
		return this.#seen;
	}
}

let fetches: Fetch[] = [];
let swaps: Swap[] = [];
const asked = new Signal();
const started = new Signal();
const handed_off = new Signal();
let said: unknown[][] = [];
/** What the code shows as the router's popstate handler returns, for the step that waits on it. */
let popped_now: ((got: ReturnType<typeof seen>) => void) | null = null;
const popped = (got: ReturnType<typeof seen>) => popped_now?.(got);
/** Clicks the router left to the browser (the rig prevents them). */
let stray_clicks: string[] = [];
let uncaught: unknown[] = [];
let setup: Scope = scope();

/** Serves the router's page fetches and the browser's view transitions through the rig's gates. */
export function rig_setup(): void {
	setup = scope();
	init(link_boot());
	patch(setup, window, 'fetch', () => (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input instanceof Request ? input.url : input), location.href);
		const signal = init?.signal ?? undefined;
		return new Promise<Response>((resolve, reject) => {
			const f: Fetch = {
				page: page_of(url.pathname),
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
			asked.heard();
		});
	});
	patch(
		setup,
		document,
		'startViewTransition',
		() =>
			((update: () => unknown) => {
				const done = Promise.withResolvers<void>();
				const swap: Swap = {
					ran: false,
					run: async () => {
						swap.ran = true;
						try {
							await update();
							done.resolve();
						} catch (error) {
							done.reject(error);
						}
						await done.promise.catch(() => {});
					}
				};
				swaps.push(swap);
				started.heard();
				return {
					updateCallbackDone: done.promise,
					ready: Promise.resolve(),
					finished: done.promise,
					skipTransition: () => {}
				};
			}) as never
	);
	patch(
		setup,
		console,
		'error',
		() =>
			(...args: unknown[]) =>
				void said.push(['error', ...args])
	);
	patch(
		setup,
		console,
		'warn',
		() =>
			(...args: unknown[]) =>
				void said.push(['warn', ...args])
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
	// (a click the router leaves to the browser would load a document over the test's own)
	const left_to_browser = (event: Event) => {
		if (event.defaultPrevented) return;
		event.preventDefault();
		stray_clicks.push((event.target as HTMLAnchorElement).pathname ?? '?');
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
function start_router(page: string, walk: Scope, cancel: { next: boolean }) {
	history.replaceState(null, '', path_of(page));
	document.body.innerHTML = body_of(page);
	// (the router starts only on a page that carries its marker: a swap's head may have replaced it)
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
	const handed: string[] = [];
	vi.spyOn(r, 'load_document').mockImplementation((url, how) => {
		handed.push(`${page_of(url.pathname)} ${how}`);
		handed_off.heard();
	});
	r.beforeNavigate((nav) => {
		if (!cancel.next) return;
		cancel.next = false;
		nav.cancel();
	});
	const added: Array<[EventTarget, string, EventListenerOrEventListenerObject | null, unknown]> =
		[];
	// (its listeners are the document's and the window's: each heard as it is added, to take off)
	const hearing = scope();
	for (const target of [window, document] as EventTarget[])
		patch(
			hearing,
			target,
			'addEventListener',
			(add) =>
				function (this: EventTarget, type, fn, options) {
					// (the router's popstate handler, then the rig's look, in one go: the microtasks the browser
					// runs after each listener would take the claim on before a listener of the rig's heard it)
					const heard =
						type === 'popstate' && typeof fn === 'function'
							? (event: Event) => {
									try {
										fn(event);
									} finally {
										popped(seen(r, handed));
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
		throw new Error(
			`formal rig: the router did not start (${added.length} listeners; marker ${!!document.querySelector('meta[name="ogygia-router"]')})`
		);
	walk.defer(() => {
		for (const [target, type, fn, options] of added)
			target.removeEventListener(type, fn, options as EventListenerOptions);
	});
	return { r, handed };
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

/** What the design says the code shows in `s`, with the code's ids of its entries. */
function wanted(s: State, ids: string[], handed: readonly string[]) {
	const nav = nav_of(s);
	const hist = hist_of(s);
	const at = s.at as number;
	const cur = s.cur as number;
	const stale = (s.stale as string[]).length;
	return {
		screen: s.screen as string,
		address: hist[at - 1],
		entry: ids[at - 1] ?? null,
		current: ids[cur - 1] ?? null,
		current_page: hist[cur - 1],
		nav: nav.kind === 'built' ? 'loading' : nav.kind,
		href: nav.kind === 'idle' ? null : new URL(path_of(nav.to), location.href).href,
		fetching: nav.kind === 'loading' && !nav.handed ? [nav.to] : [],
		swaps: (nav.kind === 'built' ? 1 : 0) + stale,
		handed: [...handed]
	};
}

/** What the code shows. */
function seen(r: SpaRouter, handed: readonly string[]) {
	const now = r.nav.now as { kind: string; href?: string };
	const current = r.history.current;
	return {
		screen: document.querySelector('main[data-page]')?.getAttribute('data-page') ?? null,
		address: page_of(location.pathname),
		entry: (history.state as { ogygia?: string } | null)?.ogygia ?? null,
		current: current.id,
		current_page: page_of(current.url.pathname),
		nav: now.kind,
		href: now.href ?? null,
		fetching: fetches.filter((f) => !f.done).map((f) => f.page),
		swaps: swaps.filter((s) => !s.ran).length,
		handed: [...handed]
	};
}

/** A step from `s` to `t`, in words. */
function describe(s: State, t: State): string {
	const last = last_of(t);
	const nav = nav_of(s);
	const of = last.t === '' ? '' : ` ${last.t}`;
	if (last.kind === 'pop' || last.kind === 'back_here')
		return `${(t.at as number) < (s.at as number) ? 'Back' : 'Forward'} to${of}`;
	if (last.kind === 'swap') return `the swap of${of} (${nav.move})`;
	return `${last.kind}${of}`;
}

/** Walks one walk of `plan`; what differed, or null. */
async function walk(plan: Plan, path: number[], w: number): Promise<string | null> {
	const S = (i: number) => plan.states[path[i]!]!;
	const walk_scope = scope();
	fetches = [];
	swaps = [];
	said = [];
	stray_clicks = [];
	uncaught = [];
	const cancel = { next: false };
	const { r, handed } = start_router(S(0).screen as string, walk_scope, cancel);
	const first = (history.state as { ogygia?: string } | null)?.ogygia;
	const ids: string[] = typeof first === 'string' ? [first] : [];
	/** The navigations the design gave the browser, with how each writes history (push: a new
	 *  entry, `assign`; else the one it is on, `replace`). */
	const want_handed: string[] = [];
	const label = (i: number) => `walk ${w}, step ${i} (${describe(S(i - 1), S(i))})`;
	const compare = (i: number, got = seen(r, handed)): string | null => {
		if (stray_clicks.length > 0)
			return `${label(i)}: the router left a click on ${stray_clicks.join(', ')} to the browser`;
		if (said.length > 0) return `${label(i)}: the code said ${JSON.stringify(said)}`;
		if (uncaught.length > 0) return `${label(i)}: uncaught ${String(uncaught[0])}`;
		const want = wanted(S(i), ids, want_handed);
		return JSON.stringify(got) === JSON.stringify(want)
			? null
			: `${label(i)}: the code shows ${JSON.stringify(got)}, the design ${JSON.stringify(want)}`;
	};
	try {
		for (let i = 1; i < path.length; i++) {
			const s = S(i - 1);
			const t = S(i);
			const last = last_of(t);
			const nav = nav_of(s);
			let found: string | null = null;
			let sync: ReturnType<typeof seen> | null = null;
			switch (last.kind) {
				case 'cancel':
				case 'link':
				case 'refresh':
				case 'join':
				case 'same':
					cancel.next = last.kind === 'cancel';
					click(last.t);
					cancel.next = false;
					// (the claim is the click's own: the code it claims is in a few microtasks on)
					sync = seen(r, handed);
					break;
				case 'pop':
				case 'back_here': {
					const heard_pop = Promise.withResolvers<ReturnType<typeof seen>>();
					popped_now = (got) => {
						popped_now = null;
						heard_pop.resolve(got);
					};
					if ((t.at as number) < (s.at as number)) history.back();
					else history.forward();
					let timer = 0;
					const late = new Promise<null>((resolve) => {
						timer = window.setTimeout(() => resolve(null), FAIL_AFTER_MS);
					});
					sync = await Promise.race([heard_pop.promise, late]);
					clearTimeout(timer);
					if (sync === null) found = `${label(i)}: the browser never stepped`;
					break;
				}
				case 'chunk':
					while (found === null && !fetches.some((f) => !f.done && f.page === nav.to))
						found = await asked.after(asked.seen, `fetched ${nav.to}`);
					break;
				case 'page':
				case 'handed': {
					const f = fetches.find((x) => !x.done && x.page === nav.to);
					if (f === undefined) {
						found = `${label(i)}: no fetch of ${nav.to} is out`;
						break;
					}
					const before = last.kind === 'page' ? started.seen : handed_off.seen;
					f.answer(
						last.kind === 'page'
							? new Response(html_of(nav.to), {
									headers: { 'content-type': 'text/html', 'cache-control': 'no-store' }
								})
							: new Response('a file', {
									headers: { 'content-type': 'application/octet-stream' }
								})
					);
					if (last.kind === 'handed')
						want_handed.push(`${nav.to} ${nav.move === 'push' ? 'assign' : 'replace'}`);
					found =
						last.kind === 'page'
							? await started.after(before, `started the swap of ${nav.to}`)
							: await handed_off.after(before, `gave ${nav.to} to the browser`);
					break;
				}
				case 'swap':
				case 'late': {
					const pending = swaps.filter((x) => !x.ran);
					const swap = last.kind === 'swap' ? pending.at(-1) : pending[0];
					if (swap === undefined) {
						found = `${label(i)}: no swap is waiting`;
						break;
					}
					await swap.run();
					break;
				}
				default:
					throw new Error(`formal rig: no step ${last.kind}`);
			}
			if (found !== null) return found.startsWith('walk') ? found : `${label(i)}: ${found}`;
			if (sync === null) await tick();
			const pushed =
				last.kind === 'same' ||
				(last.kind === 'swap' && nav.move === 'push' && nav_of(t).kind === 'idle');
			if (pushed) {
				const id = (history.state as { ogygia?: string } | null)?.ogygia;
				if (typeof id !== 'string' || ids.includes(id))
					return `${label(i)}: the entry pushed is ${String(id)}, not a new one`;
				ids.splice(s.at as number, ids.length, id);
			}
			const d = compare(i, sync ?? undefined);
			if (d !== null) return d;
		}
		await tick();
		await tick();
		return compare(path.length - 1);
	} finally {
		walk_scope.close();
		for (const f of fetches) if (!f.done) f.answer(new Response(null, { status: 204 }));
		for (const s of swaps) if (!s.ran) await s.run();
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
