/**
 * THE DEVTOOLS DOCK RIG: the real launcher (devtools ui.ts), the real dock (Devtools.svelte) and its
 * real Page tab (PageTab.svelte, reading the page through the real `read_page` and the real page
 * beacon) driven along the design DevtoolsDock (internal/formal/designs/DevtoolsDock.tla), one step
 * at a time, over every step of its graph at the rig's sizes, and compared with the design after
 * each (internal/notes/FORMAL.md, "Rigs: the code walked along a design").
 *
 * Each walk loads a launcher of its own (ui.ts under a query of the walk's, so its one dock is the
 * walk's), as the dev server's runtime boot installs it, with no layout saved and a page beacon of
 * the walk's. The visitor's steps are real: a click on the launcher (the plain button before the
 * dock's code is in, the dock's own after), and a press on a tab. The world's steps are the rig's:
 * the dev server's own load waits on its timer and the browser's idle callback, both held until
 * the design's idle step; the dock's code download (`import_again`'s load) is held until the design
 * lands it or fails it; the dock's refresh timer is held and fired at the design's refresh; a
 * finding comes as a warning the rig hands to the real beacon (`beacon_warning`, with a code of its
 * own: no real Svelte warning is raised), and the router's swap as the `navigated` hook the dock's
 * real record keeps.
 *
 * What it compares, after each step: the launcher (its button and its label, the download out, the
 * dock mounted), the dev server's load still to come, whether the window is open, the refreshes
 * running, the tab pressed, and, while the Page tab is on screen, the page its note names and how
 * many of the page's findings since its swap it lists. Expected values are the design's.
 */
import { vi } from 'vitest';
import { scope, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { say_took, tick, type Plan, type State } from './formal-rig-plans.ts';
import {
	_reset_beacon,
	beacon_warning,
	install_beacon
} from '../../../devtools/src/profiler/amondin.ts';
import { _restart_page_beacon } from '../../../devtools/src/profiler/amondin-standalone.ts';
import { record_hook } from '../../../devtools/src/devtools/hook-record.ts';
import { OGYGIA_DEVTOOLS_HOST } from '../../src/wire-markup.ts';
import ui_url from '../../../devtools/src/devtools/ui.ts?url';

/** The dock's code download, as the launcher asks for it: the walk's gate. */
const hooks = vi.hoisted(() => ({
	download: null as null | ((load: () => Promise<unknown>) => Promise<unknown>)
}));

vi.mock('@ogygia/core/internal/instruments', async (real) => ({
	...(await real<typeof import('@ogygia/core/internal/instruments')>()),
	import_again:
		<T>(load: () => Promise<T>) =>
		(): Promise<T> =>
			hooks.download!(load) as Promise<T>
}));

export const NAME = 'DevtoolsDock';

/** How long a signal the design waits for may take to come before the walk fails. */
const FAIL_AFTER_MS = 5000;
/** The dock's refresh (Devtools.svelte `refresh_on`). */
const REFRESH_MS = 700;
/** The launcher's wait once the page is loaded, before it asks for the browser's idle time. */
const IDLE_DELAY_MS = 500;
/** The launcher's idle callback's deadline. */
const IDLE_TIMEOUT_MS = 3000;
/** The launcher's stand-in for an idle callback where the browser has none (WebKit). */
const NO_IDLE_MS = 1000;
const LAYOUT_KEY = 'ogygia:devtools:layout:v4';
const HOOK_RECORD = Symbol.for('ogygia.hook-record');

type Shown = { on: boolean; view: { page: string; moved: boolean; measures: number } };
type Last = { kind: string; to: string };
const last_of = (s: State) => s.last as Last;
const shown_of = (s: State) => s.shown as Shown;

/** A held timer of the code's, fired at the design's step. */
type Held = { fn: () => void; done: boolean };
/** The dock's code download, held until the design lands it or fails it. */
type Download = { land: () => void; fail: () => void; done: boolean };

let walk_no = 0;
let measured = 0;
let measured_at = -1;
let downloads: Download[] = [];
let loops: Held[] = [];
let idle_timers: Held[] = [];
let idles: Held[] = [];
let holding_idle = false;
let said: unknown[][] = [];
let uncaught: unknown[] = [];
let asked: Array<() => void> = [];
let setup: Scope = scope();
let walk_scope: Scope = scope();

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

const wake = () => {
	for (const w of asked.splice(0)) w();
};

/** Holds the dock's download, its refresh timer and the dev server's idle wait, quiets the page
 *  beacon's posts, and hears the code's words. */
export function rig_setup(): void {
	setup = scope();
	const g = globalThis as Record<string, unknown>;
	g.__OGYGIA_DEVTOOLS__ = true;
	g.__OGYGIA_DEVTOOLS_LAZY__ = false;
	setup.defer(() => {
		delete g.__OGYGIA_DEVTOOLS__;
		delete g.__OGYGIA_DEVTOOLS_LAZY__;
	});
	hooks.download = (load) =>
		new Promise((resolve, reject) => {
			const d: Download = {
				land: () => {
					d.done = true;
					load().then((mod) => {
						const app = mod as typeof import('../../../devtools/src/devtools/ui-app.ts');
						resolve({
							...app,
							mount_app: (...args: Parameters<typeof app.mount_app>) => {
								const stop = app.mount_app(...args);
								walk_scope.defer(stop);
								return stop;
							}
						});
					}, reject);
				},
				fail: () => {
					d.done = true;
					reject(new TypeError('Failed to fetch dynamically imported module: ui-app.ts'));
				},
				done: false
			};
			downloads.push(d);
			wake();
		});
	setup.defer(() => (hooks.download = null));
	patch(
		setup,
		window,
		'setInterval',
		(set) =>
			((fn: () => void, ms?: number, ...rest: unknown[]) => {
				if (ms !== REFRESH_MS) return set(fn, ms, ...rest);
				const t: Held = { fn, done: false };
				loops.push(t);
				wake();
				return t;
			}) as never
	);
	patch(
		setup,
		window,
		'setTimeout',
		(set) =>
			((fn: () => void, ms?: number, ...rest: unknown[]) => {
				if (!holding_idle || (ms !== IDLE_DELAY_MS && ms !== NO_IDLE_MS))
					return set(fn, ms, ...rest);
				const t: Held = { fn, done: false };
				idle_timers.push(t);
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
					const held = [...loops, ...idle_timers].find((x) => x === t);
					if (held !== undefined) held.done = true;
					else original(t as number);
				}) as never
		);
	if ('requestIdleCallback' in window) {
		patch(
			setup,
			window,
			'requestIdleCallback',
			(request) =>
				((fn: IdleRequestCallback, options?: IdleRequestOptions) => {
					if (options?.timeout !== IDLE_TIMEOUT_MS) return request(fn, options);
					const t: Held = {
						fn: () => fn({ didTimeout: false, timeRemaining: () => 50 }),
						done: false
					};
					idles.push(t);
					return -idles.length;
				}) as never
		);
		patch(
			setup,
			window,
			'cancelIdleCallback',
			(cancel) =>
				((id: number) => {
					if (id < 0) {
						const held = idles[-id - 1];
						if (held !== undefined) held.done = true;
					} else cancel(id);
				}) as never
		);
	}
	patch(setup, navigator, 'sendBeacon', () => () => true);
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
	const meta = document.createElement('meta');
	meta.name = 'ogygia-profiler-beacon';
	meta.content = '/__profiler/amondin';
	document.head.append(meta);
	setup.defer(() => {
		meta.remove();
		_reset_beacon();
		localStorage.removeItem(LAYOUT_KEY);
		delete (globalThis as Record<symbol, unknown>)[HOOK_RECORD];
	});
}

export function rig_teardown(): void {
	setup.close();
	vi.restoreAllMocks();
}

/** The walk's launcher, installed as the dev server's runtime boot installs it; its shadow root. */
async function start_launcher(w: number): Promise<ShadowRoot> {
	localStorage.removeItem(LAYOUT_KEY);
	delete (globalThis as Record<symbol, unknown>)[HOOK_RECORD];
	_reset_beacon();
	_restart_page_beacon();
	install_beacon(true);
	const ui = (await import(
		/* @vite-ignore */ `${ui_url}?w=${w}`
	)) as typeof import('../../../devtools/src/devtools/ui.ts');
	holding_idle = true;
	try {
		ui.install_devtools_ui();
	} finally {
		holding_idle = false;
	}
	const host = document.querySelector(`[${OGYGIA_DEVTOOLS_HOST}]`);
	if (!(host instanceof HTMLElement) || host.shadowRoot === null)
		throw new Error('formal rig: the launcher made no host');
	walk_scope.defer(() => host.remove());
	return host.shadowRoot;
}

/** What the design says the code shows in `s`. */
function wanted(s: State) {
	const shown = shown_of(s);
	const dock = s.dock as string;
	return {
		dock,
		label: dock === 'mounted' ? null : dock === 'loading' && s.asked ? 'loading…' : 'og devtools',
		idle: s.idle as boolean,
		open: s.open as boolean,
		loops: s.loops as number,
		tab: s.open ? (s.tab as string) : null,
		shown: shown.on
			? { page: shown.view.moved ? `/${shown.view.page}` : '-', measures: shown.view.measures }
			: null
	};
}

/** What the code shows. */
function seen(root: ShadowRoot) {
	const mounted = root.querySelector('[data-og-panel-toggle].launch') !== null;
	const button = root.querySelector('button[data-og-panel-toggle]:not(.launch)');
	const win = root.querySelector('[data-og-win]');
	const page_tab = root.querySelector('[data-og-vitals] .vital') !== null;
	const warned = root.querySelector(
		'[data-og-page-findings] li[data-code="svelte-hydration-warning"]'
	);
	const mine = `w${walk_no}m`;
	return {
		dock: mounted ? 'mounted' : downloads.some((d) => !d.done) ? 'loading' : 'button',
		label: mounted ? null : (button?.textContent ?? null),
		idle: idle_timers.some((t) => !t.done) || idles.some((t) => !t.done),
		open: win !== null,
		loops: loops.filter((t) => !t.done).length,
		tab:
			win === null
				? null
				: (root.querySelector('[data-og-tab][aria-selected="true"]')?.getAttribute('data-og-tab') ??
					null),
		shown: page_tab
			? {
					page: root.querySelector('[data-og-page-nav] code')?.textContent ?? '-',
					measures: (warned?.textContent ?? '').split(mine).length - 1
				}
			: null
	};
}

/** Walks one walk of `plan`; what differed, or null. */
async function walk(plan: Plan, path: number[], w: number): Promise<string | null> {
	const S = (i: number) => plan.states[path[i]!]!;
	walk_scope = scope();
	walk_no = w;
	measured = 0;
	measured_at = -1;
	downloads = [];
	loops = [];
	idle_timers = [];
	idles = [];
	said = [];
	uncaught = [];
	const root = await start_launcher(w);
	const label = (i: number) =>
		i === 0 ? `walk ${w}, its start` : `walk ${w}, step ${i} (${last_of(S(i)).kind})`;
	const compare = (i: number): string | null => {
		if (said.length > 0) return `${label(i)}: the code said ${JSON.stringify(said.map(String))}`;
		if (uncaught.length > 0) return `${label(i)}: uncaught ${String(uncaught[0])}`;
		const got = seen(root);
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
				case 'idle': {
					const due = idle_timers.filter((x) => !x.done);
					if (due.length === 0) {
						found = "the dev server's load has no timer pending";
						break;
					}
					holding_idle = true;
					try {
						for (const x of due) {
							x.done = true;
							x.fn();
						}
					} finally {
						holding_idle = false;
					}
					for (const x of [...idle_timers, ...idles].filter((y) => !y.done)) {
						x.done = true;
						x.fn();
					}
					found = await until(() => downloads.some((d) => !d.done), "asked for the dock's code");
					break;
				}
				case 'click': {
					const n = downloads.length;
					const toggle = root.querySelector('[data-og-panel-toggle]');
					if (!(toggle instanceof HTMLElement)) {
						found = 'no launcher to click';
						break;
					}
					toggle.click();
					if (s.dock === 'button')
						found = await until(() => downloads.length > n, "asked for the dock's code");
					break;
				}
				case 'lands': {
					const d = downloads.find((x) => !x.done);
					if (d === undefined) {
						found = "no download of the dock's code is out";
						break;
					}
					d.land();
					found = await until(
						() =>
							root.querySelector('[data-og-panel-toggle].launch') !== null &&
							(root.querySelector('[data-og-win]') !== null) === (t.open as boolean) &&
							loops.filter((x) => !x.done).length === (t.loops as number),
						'mounted the dock'
					);
					break;
				}
				case 'fails': {
					const d = downloads.find((x) => !x.done);
					if (d === undefined) {
						found = "no download of the dock's code is out";
						break;
					}
					d.fail();
					found = await until(() => said.length > 0, 'said the download failed');
					if (found === null) {
						const told = said.splice(0);
						if (told.length !== 1 || !String(told[0]![1]).includes('devtools_dock_load_failed'))
							found = `said ${JSON.stringify(told.map(String))} of a failed download`;
					}
					break;
				}
				case 'press': {
					const b = root.querySelector(`[data-og-tab="${last_of(t).to}"]`);
					if (!(b instanceof HTMLElement)) {
						found = `no ${last_of(t).to} tab to press`;
						break;
					}
					b.click();
					break;
				}
				case 'measure':
					measured++;
					measured_at = performance.now();
					beacon_warning({
						code: `w${w}m${measured}`,
						message: 'a value the server and the browser disagree on',
						file: 'formal.svelte',
						t: measured_at
					});
					break;
				case 'navigate':
					found = await until(
						() => performance.now() > measured_at,
						'let the clock pass the last finding'
					);
					if (found !== null) break;
					record_hook('navigated', {
						from: '/',
						to: `/${last_of(t).to}`,
						type: 'link',
						t: performance.now(),
						fetched: 0,
						styled: 0,
						swapped: performance.now(),
						reconciled: true
					} as never);
					break;
				case 'refresh': {
					const due = loops.filter((x) => !x.done);
					if (due.length === 0) {
						found = 'no refresh is running';
						break;
					}
					for (const x of due) x.fn();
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
				const steps = path.slice(1).map((s, i) => {
					const l = last_of(plan.states[s]!);
					return `  ${i + 1}. ${l.kind}${l.to === 'none' ? '' : ` ${l.to}`}`;
				});
				out.push([d, 'the walk:', ...steps].join('\n'));
				if (stop_at_first) break;
			}
		}
	} finally {
		await say_took(took, step_counts);
	}
	return out;
}
