/**
 * THE SOFT REFRESH RIG: the real soft refresh (`SpaRouter.invalidateAll`, src/runtime/router.ts, and
 * `invalidate_all` with its machine, router-nav.ts and soft-refresh.ts) driven along the design
 * SoftRefresh (internal/formal/designs/SoftRefresh.tla) beside a real click navigation, one step at
 * a time, over every step of its graph at the rig's sizes, and compared with the design after each
 * (internal/notes/FORMAL.md, "Rigs: the code walked along a design").
 *
 * Each walk starts a router of its own on its first page, as the runtime starts it. The app's steps
 * are real: `invalidateAll()` on the router, and a click on a link. The network's are the rig's: each
 * page fetch is held until the design answers it (an ogygia page, a page that is not one, or a
 * failed fetch), and an aborted one fails as the browser's does. A fetch asked again after its
 * abort (a refresh's cache bump asks a navigation's page again) is held as the one it stands for.
 * The one stand-in is the router's
 * `reload`: `location` cannot be reloaded under the test, so the rig counts it, and the page stays.
 *
 * What it compares, after each step: the page on screen, what the head says it is of (a meta each
 * page and each refresh's answer carries), the navigation machine's state, the soft refresh
 * machine's, the fetches out, the reloads asked by page, the `soft_refresh_failed` words, and which
 * callers' promises settled. A refresh that ended and whose promise the design has yet to settle
 * may have settled in the code already (it does a few microtasks after its abort): its promise is
 * held to the design at the design's step that settles it. Expected values are the design's. Every
 * wait is on a signal (a fetch asked for, a promise settled, the navigation idle); none times a
 * download.
 */
import { vi } from 'vitest';
import { scope, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { say_took, tick, type Plan, type State } from './formal-rig-plans.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { L_SOFT } from '../../src/runtime/boot-link-index.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { nav_link } from '../../src/runtime/router-nav.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';

export const NAME = 'SoftRefresh';

/** How long a signal the design waits for may take to come before the walk fails. */
const FAIL_AFTER_MS = 5000;
const ROOT = '/formal-soft/';
const RELOAD_MARK = 'ogygia:soft-refresh-reload';
const path_of = (page: string) => `${ROOT}${page}`;
const page_of = (path: string) => (path.startsWith(ROOT) ? path.slice(ROOT.length) : `?${path}`);
const body_of = (page: string) => `<main data-page="${page}">${page}</main>`;
const page_html = (page: string, of: string, router: boolean) =>
	`<!doctype html><html><head>${router ? '<meta name="ogygia-router" content="plain">' : ''}<meta name="ogygia-csr" content="false"><meta name="rig-v" content="${of}"><title>${page}</title></head><body>${body_of(page)}</body></html>`;
const NOT_OURS = '<!doctype html><html><head><title>not ours</title></head><body>x</body></html>';
const html = (body: string) =>
	new Response(body, { headers: { 'content-type': 'text/html', 'cache-control': 'no-store' } });

type Call = { st: string; page: string };
type Last = { kind: string; c: number };
const calls_of = (s: State) => s.call as Call[];
const nav_of = (s: State) => s.nav as { kind: string; to: string };
const last_of = (s: State) => s.last as Last;
const settled_of = (s: State) => s.settled as boolean[];

/** A page fetch the code asked for, held until the rig answers it; `tag` says whose it is. */
type Fetch = {
	page: string;
	tag: string;
	answer: (res: Response) => void;
	fail: () => void;
	done: boolean;
	aborted: boolean;
};

let fetches: Fetch[] = [];
/** Whose the fetches the step asks are. */
let asking: string | null = null;
let asked: Array<() => void> = [];
let said: unknown[][] = [];
let failed_words = 0;
let uncaught: unknown[] = [];
let stray_clicks: string[] = [];
let setup: Scope = scope();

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

/** Serves the code's page fetches through the rig's gate and hears its words. */
export function rig_setup(): void {
	setup = scope();
	init(link_boot());
	patch(setup, window, 'fetch', () => (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input instanceof Request ? input.url : input), location.href);
		const signal = init?.signal ?? undefined;
		return new Promise<Response>((resolve, reject) => {
			const page = page_of(url.pathname);
			// (the navigation's fetch, aborted by a refresh's cache bump, asked again: each is once)
			const again = fetches.find((x) => x.aborted && x.tag === 'nav' && x.page === page);
			if (again !== undefined) again.aborted = false;
			const f: Fetch = {
				page,
				tag: again !== undefined ? 'nav' : (asking ?? '?'),
				aborted: false,
				answer: (res) => {
					f.done = true;
					resolve(res);
				},
				fail: () => {
					f.done = true;
					reject(new TypeError('Failed to fetch'));
				},
				done: false
			};
			signal?.addEventListener('abort', () => {
				if (f.done) return;
				f.done = true;
				f.aborted = true;
				reject(new DOMException('The fetch was aborted', 'AbortError'));
			});
			fetches.push(f);
			for (const r of asked.splice(0)) r();
		});
	});
	patch(setup, console, 'warn', () => (...args: unknown[]) => {
		if (args.some((a) => String(a).includes('soft_refresh_failed'))) failed_words++;
		else said.push(['warn', ...args]);
	});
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
function start_router(page: string, walk: Scope) {
	history.replaceState(null, '', path_of(page));
	document.body.innerHTML = body_of(page);
	for (const m of document.head.querySelectorAll('meta[name="rig-v"]')) m.remove();
	const tags = new DOMParser().parseFromString(page_html(page, page, true), 'text/html').head;
	for (const node of Array.from(
		tags.querySelectorAll('meta[name="ogygia-router"], meta[name="rig-v"]')
	)) {
		if (
			node.getAttribute('name') === 'ogygia-router' &&
			document.querySelector('meta[name="ogygia-router"]')
		)
			continue;
		const copy = document.adoptNode(node);
		document.head.append(copy);
		walk.defer(() => copy.remove());
	}
	walk.defer(() => {
		for (const m of document.head.querySelectorAll('meta[name="rig-v"]')) m.remove();
	});
	runtime_session.adopt_document_head();
	prepare_spa_document();
	const r = new SpaRouter();
	r.bust_page_cache();
	const reloads: string[] = [];
	vi.spyOn(r, 'reload').mockImplementation(() => void reloads.push(page_of(location.pathname)));
	vi.spyOn(r, 'load_document').mockImplementation(
		(url) => void said.push(['handed to the browser', page_of(url.pathname)])
	);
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
	return { r, reloads };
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

/** What the design says the code shows in `s`; `loose` names the calls whose promise is not
 *  compared (ended, and not yet settled by the design). */
function wanted(s: State) {
	const calls = calls_of(s);
	const shown = s.shown as { p: string; by: number };
	const reloads = s.reloads as Record<string, number>;
	const nav = nav_of(s);
	return {
		screen: s.screen as string,
		shown: [shown.by === 0 ? shown.p : `${shown.p} r${shown.by}`],
		nav: nav.kind,
		soft: calls.some((c) => c.st === 'out' || c.st === 'held') ? 'refreshing' : 'idle',
		fetching: [
			...(nav.kind === 'loading' ? [`nav ${nav.to}`] : []),
			...calls.flatMap((c, i) => (c.st === 'out' ? [`refresh ${i + 1} ${c.page}`] : []))
		].sort(),
		reloads: Object.keys(reloads)
			.sort()
			.flatMap((p) => Array.from({ length: reloads[p]! }, () => p)),
		words: s.said as number,
		settled: settled_of(s).map((done, i) => (calls[i]!.st === 'ended' && !done ? 'either' : done))
	};
}

/** What the code shows. */
function seen(r: SpaRouter, reloads: readonly string[], promises: Array<{ settled: boolean }>) {
	return {
		screen: document.querySelector('main[data-page]')?.getAttribute('data-page') ?? null,
		shown: Array.from(document.head.querySelectorAll('meta[name="rig-v"]')).map((m) =>
			m.getAttribute('content')
		),
		nav: (r.nav.now as { kind: string }).kind,
		soft: nav_link()[L_SOFT].kind,
		fetching: fetches
			.filter((f) => !f.done)
			.map((f) => `${f.tag} ${f.page}`)
			.sort(),
		reloads: [...reloads].sort(),
		words: failed_words,
		settled: promises.map((p) => p.settled)
	};
}

/** The step into `t`, in words. */
function describe(t: State): string {
	const last = last_of(t);
	return last.c === 0 ? last.kind : `${last.kind} ${last.c}`;
}

/** Walks one walk of `plan`; what differed, or null. */
async function walk(plan: Plan, path: number[], w: number): Promise<string | null> {
	const S = (i: number) => plan.states[path[i]!]!;
	const walk_scope = scope();
	fetches = [];
	said = [];
	failed_words = 0;
	uncaught = [];
	stray_clicks = [];
	sessionStorage.removeItem(RELOAD_MARK);
	const { r, reloads } = start_router(S(0).screen as string, walk_scope);
	const promises = calls_of(S(0)).map(() => ({ called: false, settled: false }));
	const label = (i: number) =>
		i === 0 ? `walk ${w}, its start` : `walk ${w}, step ${i} (${describe(S(i))})`;
	const compare = (i: number): string | null => {
		if (stray_clicks.length > 0)
			return `${label(i)}: the router left a click on ${stray_clicks.join(', ')} to the browser`;
		if (said.length > 0) return `${label(i)}: the code said ${JSON.stringify(said)}`;
		if (uncaught.length > 0) return `${label(i)}: uncaught ${String(uncaught[0])}`;
		const got = seen(r, reloads, promises);
		const want = wanted(S(i));
		got.settled = got.settled.map((done, c) => (want.settled[c] === 'either' ? 'either' : done));
		return JSON.stringify(got) === JSON.stringify(want)
			? null
			: `${label(i)}: the code shows ${JSON.stringify(got)}, the design ${JSON.stringify(want)}`;
	};
	try {
		const d0 = compare(0);
		if (d0 !== null) return d0;
		for (let i = 1; i < path.length; i++) {
			const s = S(i - 1);
			const t = S(i);
			const last = last_of(t);
			const c = last.c;
			let found: string | null = null;
			const out = (tag: string) => fetches.find((f) => !f.done && f.tag === tag);
			switch (last.kind) {
				case 'refresh': {
					const before = fetches.length;
					asking = `refresh ${c}`;
					const p = r.invalidateAll();
					const held = promises[c - 1]!;
					held.called = true;
					p.then(
						() => (held.settled = true),
						(error: unknown) => {
							held.settled = true;
							uncaught.push(error);
						}
					);
					found = await until(
						() => fetches.slice(before).some((f) => f.tag === asking),
						`fetched for refresh ${c}`
					);
					asking = null;
					break;
				}
				case 'click': {
					const before = fetches.length;
					asking = 'nav';
					click(nav_of(t).to);
					found = await until(
						() => fetches.slice(before).some((f) => f.tag === 'nav'),
						`fetched ${nav_of(t).to}`
					);
					asking = null;
					break;
				}
				case 'in': {
					const f = out('nav');
					if (f === undefined) {
						found = 'no fetch of the navigation is out';
						break;
					}
					f.answer(html(page_html(f.page, f.page, true)));
					found = await until(
						() => (r.nav.now as { kind: string }).kind === 'idle',
						`took ${f.page} in`
					);
					break;
				}
				case 'page':
				case 'whole':
				case 'fail': {
					const f = out(`refresh ${c}`);
					if (f === undefined) {
						found = `no fetch of refresh ${c} is out`;
						break;
					}
					if (last.kind === 'page') f.answer(html(page_html(f.page, `${f.page} r${c}`, false)));
					else if (last.kind === 'whole') f.answer(html(NOT_OURS));
					else f.fail();
					if (settled_of(t)[c - 1])
						found = await until(() => promises[c - 1]!.settled, `settled refresh ${c}`);
					break;
				}
				case 'settle':
					found = await until(() => promises[c - 1]!.settled, `settled refresh ${c}`);
					break;
				default:
					throw new Error(`formal rig: no step ${last.kind} (from ${JSON.stringify(s)})`);
			}
			if (found !== null) return `${label(i)}: ${found}`;
			await tick();
			const d = compare(i);
			if (d !== null) return d;
		}
		await tick();
		await tick();
		return compare(path.length - 1);
	} finally {
		walk_scope.close();
		for (const f of fetches) if (!f.done) f.answer(new Response(null, { status: 204 }));
		await tick();
		await until(() => promises.every((p) => !p.called || p.settled), 'settled every refresh');
		await until(() => (r.nav.now as { kind: string }).kind === 'idle', 'ended its navigation');
	}
}

let walked = 0;

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const from = walked;
	walked += plan.walks.length;
	const took: number[] = [];
	try {
		for (const [n, path] of plan.walks.entries()) {
			const t0 = performance.now();
			const d = await walk(plan, path, from + n);
			took.push(performance.now() - t0);
			if (d !== null) {
				const steps = path.slice(1).map((s, i) => `  ${i + 1}. ${describe(plan.states[s]!)}`);
				out.push([d, 'the walk:', ...steps].join('\n'));
				if (stop_at_first) break;
			}
		}
	} finally {
		await say_took(took);
	}
	return out;
}
