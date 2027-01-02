/**
 * THE FORM CONTINUITY RIG: the real form continuity (`snapshot_forms` and `arm_form_restore`,
 * src/runtime/form-continuity.ts, called by the router's commit in router-nav.ts) driven along the
 * design FormContinuity (internal/formal/designs/FormContinuity.tla) by a real `SpaRouter`, one
 * step at a time, over every step of its graph at the rig's sizes, and compared with the design
 * after each (internal/notes/FORMAL.md, "Rigs: the code walked along a design").
 *
 * Each walk starts a router of its own on its first page, as the runtime starts it, under a path of
 * the walk's own (so what an earlier walk saved is never this walk's). Every page of a walk has that
 * one path and is told apart by its query (`?p=p1`), so a field kept under the path alone would land
 * on the other page. Each page is one island with one text field. The visitor's steps are real: a value typed into the field, the field cleared, a
 * click on a link. The network's are the rig's: each page fetch is held until the design lands it,
 * then answered with the page it lands on (a redirect when that is not the page asked), its island
 * hydrated already or still waking. The swap is the router's plain swap (the boot link's morph is
 * off: the design brings each page's own markup). An island wakes as the runtime wakes one: it is
 * marked hydrated and says `ogygia:hydrated`. The restore window's timer is held by the rig and fired
 * at the design's step that closes the window: only a timer of `RESTORE_WINDOW_MS` set while
 * `arm_form_restore` runs; every other timer is the browser's.
 *
 * What it compares, after each step: the page on screen and the address, the field's value, whether
 * the island is hydrated, the navigation machine's state, the page fetches out, the restore window's
 * timers pending, and the `ogygia:hydrated` listeners `arm_form_restore` added that are still on the
 * document (so a timer that fires and leaves the window listening differs). Expected values are the design's. Every wait is on a signal (a fetch
 * asked for, the navigation idle); none times a download.
 */
import { vi } from 'vitest';
import { scope, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { say_took, tick, type Plan, type State } from './formal-rig-plans.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { L_FORMS_RESTORE, L_FORMS_SNAPSHOT, L_MORPH } from '../../src/runtime/boot-link-index.ts';
import {
	arm_form_restore,
	RESTORE_WINDOW_MS,
	snapshot_forms
} from '../../src/runtime/form-continuity.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { runtime_session } from '../../src/runtime/session.ts';

export const NAME = 'FormContinuity';

/** How long a signal the design waits for may take to come before the walk fails. */
const FAIL_AFTER_MS = 5000;

/** The path of walk `w`'s pages, its own; each page is its query `p`. */
let root = '/formal-forms/page';
const path_of = (page: string) => `${root}?p=${page}`;
const page_of = (url: URL) =>
	url.pathname === root ? (url.searchParams.get('p') ?? `?${url.href}`) : `?${url.href}`;
const body_of = (page: string, live: boolean) =>
	`<main data-page="${page}"><ogygia-region entry="/formal-form.js" endpoint="/islands"${live ? ' data-hydrated=""' : ''}><input name="kept"></ogygia-region></main>`;
const page_html = (page: string, live: boolean) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"><title>${page}</title></head><body>${body_of(page, live)}</body></html>`;
const html = (body: string) =>
	new Response(body, {
		status: 200,
		headers: { 'content-type': 'text/html', 'cache-control': 'no-store' }
	});
/** `body`, as the answer of a fetch the server redirected to `page`. */
const redirected = (body: string, page: string) => {
	const res = html(body);
	Object.defineProperty(res, 'redirected', { value: true });
	Object.defineProperty(res, 'url', { value: new URL(path_of(page), location.href).href });
	return res;
};

type Nav = { out: boolean; to: string; lands: string };
type Window = { open: boolean };
type Last = { kind: string };
const nav_of = (s: State) => s.nav as Nav;
const window_of = (s: State) => s.window as Window;
const last_of = (s: State) => s.last as Last;
const value_of = (n: number) => (n === 0 ? '' : `v${n}`);

/** A page fetch the code asked for, held until the rig answers it. */
type Fetch = { page: string; answer: (res: Response) => void; done: boolean };

/** The restore window's timer, held until the design closes the window. */
type Timer = { fn: () => void; done: boolean };

let fetches: Fetch[] = [];
let timers: Timer[] = [];
let arming = false;
let restoring: Array<[EventListenerOrEventListenerObject | null, boolean]> = [];
const capture_of = (options: unknown) =>
	typeof options === 'boolean' ? options : Boolean((options as { capture?: boolean })?.capture);
let asked: Array<() => void> = [];
let said: unknown[][] = [];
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

/** Serves the code's page fetches through the rig's gate, holds the restore window's timer, turns
 *  the real form continuity on with the plain swap, and hears the code's words. */
export function rig_setup(): void {
	setup = scope();
	const link = link_boot();
	init(link);
	patch(setup, link, L_FORMS_SNAPSHOT, () => snapshot_forms);
	patch(setup, link, L_FORMS_RESTORE, () => (page: string) => {
		arming = true;
		try {
			arm_form_restore(page);
		} finally {
			arming = false;
		}
	});
	patch(
		setup,
		document,
		'addEventListener',
		(add) =>
			function (
				this: Document,
				type: string,
				fn: EventListenerOrEventListenerObject,
				options?: boolean | AddEventListenerOptions
			) {
				if (arming && type === 'ogygia:hydrated') restoring.push([fn, capture_of(options)]);
				return add.call(this, type, fn, options);
			}
	);
	patch(
		setup,
		document,
		'removeEventListener',
		(remove) =>
			function (
				this: Document,
				type: string,
				fn: EventListenerOrEventListenerObject,
				options?: boolean | EventListenerOptions
			) {
				if (type === 'ogygia:hydrated') {
					const capture = capture_of(options);
					restoring = restoring.filter(([f, c]) => f !== fn || c !== capture);
				}
				return remove.call(this, type, fn, options);
			}
	);
	patch(setup, link, L_MORPH, () => null);
	patch(
		setup,
		window,
		'setTimeout',
		(set) =>
			((fn: () => void, ms?: number, ...rest: unknown[]) => {
				if (!arming || ms !== RESTORE_WINDOW_MS) return set(fn, ms, ...rest);
				const t: Timer = { fn, done: false };
				timers.push(t);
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
	patch(setup, window, 'fetch', () => (input: RequestInfo | URL) => {
		const url = new URL(String(input instanceof Request ? input.url : input), location.href);
		return new Promise<Response>((resolve) => {
			const f: Fetch = {
				page: page_of(url),
				answer: (res) => {
					f.done = true;
					resolve(res);
				},
				done: false
			};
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
	// @why a click on a link nobody prevents loads its page over the test's own document (test: test/browser/formal-form-continuity-forks.test.ts › the real form continuity takes every step of the design FormContinuity at the rig’s sizes, compared with the design after each)
	const left_to_browser = (event: Event) => {
		if (event.defaultPrevented) return;
		event.preventDefault();
		stray_clicks.push((event.target as HTMLAnchorElement).href ?? '?');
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

/** A router of the walk's own, on `page` (its island hydrated when `live`), started as the runtime
 *  starts it; its listeners go with `walk`. */
function start_router(page: string, live: boolean, walk: Scope): SpaRouter {
	history.replaceState(null, '', path_of(page));
	document.body.innerHTML = body_of(page, live);
	if (!document.querySelector('meta[name="ogygia-router"]')) {
		const marker = document.createElement('meta');
		marker.name = 'ogygia-router';
		marker.content = 'plain';
		document.head.append(marker);
		walk.defer(() => marker.remove());
	}
	runtime_session.adopt_document_head();
	prepare_spa_document();
	const r = new SpaRouter();
	r.bust_page_cache();
	vi.spyOn(r, 'reload').mockImplementation(() => void said.push(['reload']));
	vi.spyOn(r, 'load_document').mockImplementation(
		(url) => void said.push(['handed', url.pathname])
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

const region = () => document.querySelector('ogygia-region');
const field = () => document.querySelector<HTMLInputElement>('ogygia-region input');

/** What the design says the code shows in `s`. */
function wanted(s: State) {
	const nav = nav_of(s);
	return {
		screen: s.screen as string,
		address: s.screen as string,
		field: value_of(s.field as number),
		hydrated: s.island === 'live',
		nav: nav.out ? 'loading' : 'idle',
		fetching: nav.out ? [nav.to] : [],
		window: window_of(s).open ? 1 : 0,
		listening: window_of(s).open ? 1 : 0
	};
}

/** What the code shows. */
function seen(r: SpaRouter) {
	return {
		screen: document.querySelector('main[data-page]')?.getAttribute('data-page') ?? null,
		address: page_of(new URL(location.href)),
		field: field()?.value ?? null,
		hydrated: region()?.hasAttribute('data-hydrated') ?? null,
		nav: (r.nav.now as { kind: string }).kind,
		fetching: fetches.filter((f) => !f.done).map((f) => f.page),
		window: timers.filter((t) => !t.done).length,
		listening: restoring.length
	};
}

/** Walks one walk of `plan`; what differed, or null. */
async function walk(plan: Plan, path: number[], w: number): Promise<string | null> {
	const S = (i: number) => plan.states[path[i]!]!;
	const walk_scope = scope();
	root = `/formal-forms/w${w}/page`;
	fetches = [];
	timers = [];
	restoring = [];
	said = [];
	uncaught = [];
	stray_clicks = [];
	const r = start_router(S(0).screen as string, S(0).island === 'live', walk_scope);
	const label = (i: number) =>
		i === 0 ? `walk ${w}, its start` : `walk ${w}, step ${i} (${last_of(S(i)).kind})`;
	const compare = (i: number): string | null => {
		if (stray_clicks.length > 0)
			return `${label(i)}: the router left a click on ${stray_clicks.join(', ')} to the browser`;
		if (said.length > 0) return `${label(i)}: the code said ${JSON.stringify(said)}`;
		if (uncaught.length > 0) return `${label(i)}: uncaught ${String(uncaught[0])}`;
		const got = seen(r);
		const want = wanted(S(i));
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
	await tick();
	const left = await until(
		() => (r.nav.now as { kind: string }).kind === 'idle',
		'ended its navigation'
	);
	for (const t of timers.splice(0)) if (!t.done) t.fn();
	if (left !== null) throw new Error(`formal rig: walk ${w}, once it ended: ${left}`);
	if ('error' in result) throw result.error;
	return result.differed;

	async function steps(): Promise<string | null> {
		const d0 = compare(0);
		if (d0 !== null) return d0;
		for (let i = 1; i < path.length; i++) {
			const s = S(i - 1);
			const t = S(i);
			let found: string | null = null;
			switch (last_of(t).kind) {
				case 'type':
				case 'clear': {
					const f = field();
					if (f === null) {
						found = 'no field is on the page';
						break;
					}
					f.value = value_of(t.field as number);
					f.dispatchEvent(new Event('input', { bubbles: true }));
					break;
				}
				case 'click': {
					const before = fetches.length;
					click(nav_of(t).to);
					found = await until(() => fetches.length > before, `fetched ${nav_of(t).to}`);
					break;
				}
				case 'land': {
					const f = fetches.find((x) => !x.done);
					if (f === undefined) {
						found = 'no page fetch is out';
						break;
					}
					const lands = nav_of(s).lands;
					const body = page_html(lands, t.island === 'live');
					f.answer(lands === f.page ? html(body) : redirected(body, lands));
					found = await until(
						() => (r.nav.now as { kind: string }).kind === 'idle',
						`took ${lands} in`
					);
					break;
				}
				case 'wake': {
					const el = region();
					if (el === null) {
						found = 'no island is on the page';
						break;
					}
					el.setAttribute('data-hydrated', '');
					el.dispatchEvent(new CustomEvent('ogygia:hydrated', { bubbles: true }));
					break;
				}
				case 'close': {
					const due = timers.filter((x) => !x.done);
					if (due.length === 0) {
						found = 'no restore window timer is pending';
						break;
					}
					for (const x of due) {
						x.done = true;
						x.fn();
					}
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
