// THE SIMULATOR'S REAL-BROWSER TIER: a run the simulator found interesting (a search's plan, a
// shrunk failure: internal/notes/dst.md), played again in a real browser on the app's build.
// Time is the page's fake clock (`context.clock`), moved on as the simulated run's was; what the
// network did to the run's own requests (a dropped download, a body cut midway) is done again to
// the same request (`context.route`, by method, path and its count on that tab); the visitor's
// actions are the plan's. At rest: no page error, no coded error ogygia said, no machine left in
// a state of work under way, and ogygia's rules (the `page` fixture). What the simulator found is
// attached, to compare.
//
// An app's spec is one call, `sim_replay(<the app's directory>)`, and its plans come from
// SIM_PLANS (a comma list of plan files). A plan of another app is skipped, and so is a generated
// app's plan when the app on disk was written from another seed (`gen` in the plan, `seed` in the
// app's `src/lib/gen/plan.json`) or drew a peer (a peer is a second server, not played yet).
import type { BrowserContext, Page, Route, TestInfo } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { check, moves, sleep, test } from './index.ts';
import {
	calm_actions,
	ear,
	island_throws_by_design,
	snapshot,
	type Observed,
	type Seen,
	type TabSeen
} from './sim-observe.ts';
import { MESSAGE_PAGES } from '@ogygia/machine';

/** `SIM_OBSERVE=<dir>`: the differential's run (internal/sim/src/differ.ts). Calm: no wire fault,
 *  none of `NOT_CALM`'s actions; after each action the world is let come to rest and looked at,
 *  and what was seen goes to `<dir>/<plan>.<browser>.json`. */
const OBSERVE = process.env.SIM_OBSERVE;

type Action =
	| { kind: 'click' | 'press'; tab: number; nth: number }
	| { kind: 'goto'; tab: number; path: string }
	| { kind: 'back' | 'forward' | 'reload' | 'offline' | 'online'; tab: number }
	| { kind: 'open' | 'background'; path: string }
	| { kind: 'wait'; ms: number }
	| { kind: 'deploy' }
	| { kind: 'away'; tab: number; nth: number; ms: number }
	| { kind: 'hurry'; tab: number; nth: number; next: number; after: number }
	| { kind: 'hover'; tab: number; nth: number }
	| { kind: 'eager'; tab: number; path: string; nth: number; after: number }
	| { kind: 'twice'; tab: number; nth: number; after: number }
	| {
			kind: 'outage';
			tab: number;
			during: 'click' | 'press' | 'wait';
			nth: number;
			after: number;
			lasts: number;
	  };

/** What the network did to one of the run's requests: the `nth` of `method path` its tab made. */
interface WireFault {
	readonly tab: number;
	readonly method: string;
	readonly path: string;
	readonly nth: number;
	readonly kind: 'drop' | 'cut';
}

/** A plan file, as the simulator writes it (internal/sim/src/cli.ts `plan_json`). */
export interface BrowserPlan {
	readonly app: string;
	readonly seed: number;
	/** A generated app's seed, the app the run was on; absent for a hand-written app. */
	readonly gen?: number;
	readonly plan: { readonly actions: readonly Action[] };
	readonly wire?: readonly WireFault[];
	/** What the simulator found on the run. */
	readonly found?: readonly string[];
	/** What the simulator saw after each action (a calm run's plan, for the differential). */
	readonly seen?: readonly Seen[];
}

/**
 * The moment of its document's load an eager press (action `i`) waits for: `rest` when the
 * simulator's press came once the load was at rest (its moves for the new document show the
 * critical wait settled and never touched, and no island woke by the press), else null (press
 * `after` ms from the commit, as planned). The simulator loads a page in a few virtual ms, with no
 * CPU time, and a browser takes longer: the same ms would test another moment of the load on each
 * side.
 */
export function eager_waits_for(p: BrowserPlan, i: number): 'rest' | null {
	const a = p.plan.actions[i];
	if (a?.kind !== 'eager') return null;
	const tab = p.seen?.[i + 1]?.tabs[a.tab];
	const gate = (tab?.moves ?? '').split('\n').filter((m) => m.startsWith('critical-gate#'));
	const settled =
		gate.some((m) => m.endsWith(' -> settled')) && !gate.some((m) => m.includes('touched'));
	return settled && !/data-og-woke="interaction"/.test(tab!.dom) ? 'rest' : null;
}

/** Until `tab`'s load is at rest (its machines' moves, rules builds): its critical wait settled
 *  and no island waking; at most `ms` on the page's clock. */
async function until_rest(context: BrowserContext, tab: Page, ms: number): Promise<void> {
	for (let left = ms; left > 0; left -= 10) {
		const moves =
			// oxlint-disable-next-line ogygia/no-silent-failures -- a document between loads reads as not at rest yet
			(await tab
				.evaluate(() => (window as unknown as { __ogygia_moves?: () => string }).__ogygia_moves?.())
				.catch(() => '')) ?? '';
		const last = new Map<string, string>();
		for (const m of moves.split('\n')) {
			const at = /^(wake#\d+) \S+ -> (\S+)$/.exec(m);
			if (at) last.set(at[1], at[2]);
		}
		const waking = [...last.values()].includes('waking');
		if (/^critical-gate#\d+ \S+ -> settled$/m.test(moves) && !waking) return;
		await pass(context, 10);
	}
}

/** An error a tab said: an uncaught one, or a coded console error, with the address it showed. */
export interface Said {
	readonly tab: number;
	readonly url: string;
	readonly line: string;
}

/** Which of `said` fail the run (`judged`), as the simulator's `page_errors` judges them: excused
 *  are what a tab the network failed said (`faulted`) and the error of an island that throws on
 *  purpose, on its own page (`ISLAND_THROWS_BY_DESIGN`, ./sim-observe.ts). */
export function judge_errors(
	said: readonly Said[],
	faulted: (tab: number) => boolean
): { judged: string[]; excused: string[] } {
	const judged: string[] = [];
	const excused: string[] = [];
	for (const s of said) {
		const by_design = island_throws_by_design(s.url)?.said.test(s.line) === true;
		(faulted(s.tab) || by_design ? excused : judged).push(`tab ${s.tab}: ${s.line}`);
	}
	return { judged, excused };
}

/** What a page's performance observers reported (Chromium only): a layout shift that came right
 *  after a region's content changed, or a script that ran over 50 ms. */
export type PerfEntry =
	| {
			kind: 'shift';
			tab: number;
			url: string;
			value: number;
			regions: string[];
	  }
	| {
			kind: 'task';
			tab: number;
			url: string;
			duration: number;
			source: string;
			fn: string;
	  };

/** CLS at or over this, from regions filling in, in one document, fails the run (web.dev's "poor"
 *  starts above 0.25, "good" ends at 0.1). */
export const REGION_SHIFT_LIMIT = 0.1;
/** A task at or over this, in a file of ogygia's, fails the run (the long-task line). */
export const LONG_TASK_MS = 50;

/**
 * Judges what the observers reported. `owned`: is the file at a URL ogygia's code (its runtime, or a
 * chunk that holds its coded messages)? Each region-caused shift and each long task is noted; a
 * document whose region-caused shifts add up to {@link REGION_SHIFT_LIMIT}, and a long task in
 * ogygia's code, fail.
 */
export function judge_perf(
	entries: readonly PerfEntry[],
	owned: (url: string) => boolean
): { noted: string[]; failing: string[] } {
	const noted: string[] = [];
	const failing: string[] = [];
	const by_doc = new Map<string, number>();
	for (const e of entries) {
		if (e.kind === 'shift') {
			const doc = `tab ${e.tab} ${e.url}`;
			by_doc.set(doc, (by_doc.get(doc) ?? 0) + e.value);
			noted.push(`${doc}: a shift of ${e.value.toFixed(4)} after ${e.regions.join(', ')}`);
		} else {
			const line = `tab ${e.tab} ${e.url}: a ${Math.round(e.duration)} ms task in ${e.source}${e.fn ? ` (${e.fn})` : ''}`;
			noted.push(line);
			if (e.duration >= LONG_TASK_MS && owned(e.source)) failing.push(`ogygia's code: ${line}`);
		}
	}
	for (const [doc, sum] of by_doc)
		if (sum >= REGION_SHIFT_LIMIT)
			failing.push(`${doc}: regions filling in shifted the layout by ${sum.toFixed(4)}`);
	return { noted, failing };
}

/**
 * Runs in every document before its own scripts (Chromium): a MutationObserver notes when a
 * region's content changes once the page is parsed, a `layout-shift` observer sends each shift no
 * input caused that came within 100 ms of such a change (with the regions), and a
 * `long-animation-frame` observer sends each script that ran over 50 ms. Time is a new
 * `PerformanceMark`'s, the browser's own clock, as the entries' are: the page's `performance.now`
 * and an event's `timeStamp` follow the fake clock.
 */
export function perf_watch(): void {
	type Sent = Record<string, unknown>;
	const w = window as unknown as {
		__sim_perf?: (e: Sent) => Promise<void>;
		__sim_input?: () => void;
	};
	// oxlint-disable-next-line ogygia/no-silent-failures -- the replay's own binding: it fails only as its page closes, with nothing left to record
	const send = (e: Sent) => void w.__sim_perf?.({ ...e, url: location.href });
	const now = () => new PerformanceMark('sim').startTime;
	let parsed = false;
	// oxlint-disable-next-line ogygia/owned-effects -- runs in the replayed page (an init script, no imports): the document's record for its whole life
	document.addEventListener('DOMContentLoaded', () => (parsed = true));
	let input = -Infinity;
	w.__sim_input = () => (input = now());
	const fills: Array<{ t: number; region: string }> = [];
	const KEEP = ['entry', 'wake', 'render', 'when', 'endpoint'];
	const describe = (el: Element) =>
		`<ogygia-region${[...el.attributes]
			.filter((a) => KEEP.includes(a.name))
			.map((a) => ` ${a.name}="${a.value.slice(0, 48)}"`)
			.join('')}>`;
	// oxlint-disable-next-line ogygia/owned-effects -- runs in the replayed page (an init script, no imports): the document's record for its whole life
	new MutationObserver((records) => {
		if (!parsed) return;
		const t = now();
		for (const r of records) {
			const at = r.target instanceof Element ? r.target : r.target.parentElement;
			const region = at?.closest('ogygia-region');
			if (region) fills.push({ t, region: describe(region) });
		}
		if (fills.length > 200) fills.splice(0, fills.length - 200);
	}).observe(document, { childList: true, subtree: true, characterData: true });
	try {
		// oxlint-disable-next-line ogygia/owned-effects -- runs in the replayed page (an init script, no imports): the document's record for its whole life
		new PerformanceObserver((list) => {
			for (const e of list.getEntries() as unknown as Array<{
				startTime: number;
				value: number;
				hadRecentInput: boolean;
			}>) {
				// (one the visitor's action caused, as CLS leaves out a shift within 500 ms of input)
				if (e.hadRecentInput || e.startTime - input < 500) continue;
				const by = fills.filter((f) => f.t <= e.startTime && e.startTime - f.t < 100);
				if (by.length === 0) continue;
				send({
					kind: 'shift',
					value: e.value,
					regions: [...new Set(by.map((f) => f.region))].slice(0, 3)
				});
			}
		}).observe({ type: 'layout-shift', buffered: true });
		// oxlint-disable-next-line ogygia/no-silent-failures -- an engine with no layout-shift entries (the run notes none)
	} catch {}
	try {
		// oxlint-disable-next-line ogygia/owned-effects -- runs in the replayed page (an init script, no imports): the document's record for its whole life
		new PerformanceObserver((list) => {
			for (const e of list.getEntries() as unknown as Array<{
				scripts?: Array<{
					duration: number;
					sourceURL: string;
					sourceFunctionName: string;
				}>;
			}>)
				for (const s of e.scripts ?? [])
					if (s.duration > 50 && s.sourceURL)
						send({
							kind: 'task',
							duration: s.duration,
							source: s.sourceURL,
							fn: s.sourceFunctionName
						});
		}).observe({ type: 'long-animation-frame', buffered: true });
		// oxlint-disable-next-line ogygia/no-silent-failures -- an engine with no long-animation-frame entries
	} catch {}
}

/** The plans SIM_PLANS names, read. */
function plans(): Array<{ file: string; plan: BrowserPlan }> {
	return (process.env.SIM_PLANS ?? '')
		.split(',')
		.filter(Boolean)
		.map((file) => ({
			file,
			plan: JSON.parse(readFileSync(file, 'utf8')) as BrowserPlan
		}));
}

/** The generated app on disk at `app`: its seed and whether it drew a peer, or null for an app
 *  nobody generated. */
function generated(app: string): { seed: number; peer: boolean } | null {
	const at = join(app, 'src', 'lib', 'gen', 'plan.json');
	if (!existsSync(at)) return null;
	const p = JSON.parse(readFileSync(at, 'utf8')) as {
		seed: number;
		peer?: unknown;
	};
	return { seed: p.seed, peer: p.peer != null };
}

/** Why `p` cannot be played on the app at `app`, or null when it can. */
export function unplayable(p: BrowserPlan, app: string): string | null {
	// (by the app's folder name: a plan made in another checkout is still this app's)
	if (basename(p.app) !== basename(app)) return `a plan of ${p.app}`;
	const gen = generated(app);
	if (gen === null) return null;
	if (p.gen !== gen.seed)
		return `a plan of generated app ${p.gen ?? '(unknown)'}, and the app on disk is ${gen.seed}`;
	if (gen.peer) return 'the generated app has a peer (a second server, not played yet)';
	return null;
}

/** Moves the fake clock on by `ms`, a slice at a time, with real time between for the network. */
async function pass(context: BrowserContext, ms: number): Promise<void> {
	for (let left = ms; left > 0; left -= 100) {
		await context.clock.runFor(Math.min(100, left));
		await sleep(10);
	}
}

/** A navigation the visitor made. One the network failed (offline: here every tab's, where the
 *  simulator's is one tab's) shows the browser's error page, as in the simulator, and does not end
 *  the run; anything else (a load that never ends) still does. */
async function navigated(nav: Promise<unknown>): Promise<void> {
	await nav.catch((e: Error) => {
		if (!/net::ERR_|NS_ERROR_|Could not connect|WebKit encountered/.test(e.message)) throw e;
	});
}

const LINKS = 'links' as const;
const BUTTONS = 'buttons' as const;

/** Clicks the `nth` (wrapping) of the page's same-origin links a visitor can follow, or of the
 *  buttons in its regions that are not a form's, in document order (internal/sim/src/workload.ts);
 *  false when there is none. */
async function nth_of(page: Page, list: 'links' | 'buttons', nth: number): Promise<boolean> {
	return page.evaluate(
		([list, nth]) => {
			const found: HTMLElement[] =
				list === 'links'
					? [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].filter(
							(a) => a.href.startsWith(location.origin) && !a.hasAttribute('download') && !a.target
						)
					: [...document.querySelectorAll<HTMLButtonElement>('ogygia-region button')].filter(
							(b) => !b.disabled && b.form === null
						);
			if (found.length === 0) return false;
			// (a visitor's click: the pointer goes down and up first, as the simulator's user_click)
			const el = found[nth % found.length];
			const at = { bubbles: true, cancelable: true, composed: true, button: 0 };
			el.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1, isPrimary: true }));
			el.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
			el.dispatchEvent(new PointerEvent('pointerup', { ...at, isPrimary: true }));
			el.dispatchEvent(new MouseEvent('mouseup', at));
			el.click();
			return true;
		},
		[list, nth] as const
	);
}

/** Points at link or region `nth` (of both, in document order, as the simulator counts them). */
async function hover_nth(page: Page, nth: number): Promise<void> {
	const index = await page.evaluate((nth) => {
		const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].filter(
			(a) => a.href.startsWith(location.origin) && !a.hasAttribute('download') && !a.target
		);
		const found = [...links, ...document.querySelectorAll('ogygia-region')];
		if (found.length === 0) return -1;
		const el = found[nth % found.length];
		el.setAttribute('data-sim-hover', '');
		return 0;
	}, nth);
	if (index === -1) return;
	// oxlint-disable-next-line ogygia/no-silent-failures -- an element with no box cannot be pointed at
	await page.hover('[data-sim-hover]').catch(() => {});
	await page.evaluate(() =>
		document.querySelector('[data-sim-hover]')?.removeAttribute('data-sim-hover')
	);
}

/** One test per plan SIM_PLANS names, each played on the app at `app` (its directory). */
export function sim_replay(app: string): void {
	const list = plans();
	if (list.length === 0) test('sim replay', () => test.skip(true, 'no SIM_PLANS given'));
	for (const { file, plan: p } of list) {
		test(`sim seed ${p.seed}, ${p.plan.actions.length} actions (${file.split('/').pop()})`, async ({
			page,
			context
		}, info) => {
			const why = unplayable(p, app);
			test.skip(why !== null, why ?? '');
			info.annotations.push({
				type: 'simulator found',
				description: (p.found ?? []).join('\n') || 'nothing'
			});
			await play(OBSERVE === undefined ? p : calm(p), page, context, info, file);
		});
	}
}

/** `p` as a calm run plays it: no wire fault, none of `NOT_CALM`'s actions. */
function calm(p: BrowserPlan): BrowserPlan {
	return { ...p, wire: [], plan: { ...p.plan, actions: calm_actions(p.plan.actions) } };
}

async function play(
	p: BrowserPlan,
	page: Page,
	context: BrowserContext,
	info: TestInfo,
	file: string
): Promise<void> {
	const errors: Said[] = [];
	const tabs: Page[] = [page];
	// each tab's requests, counted by method and path, so a fault meets the request it met
	const counts = new Map<string, number>();
	// THE DIFFERENTIAL (SIM_OBSERVE): what each tab heard and said, and the requests made, since the
	// last look
	const heard = new Map<Page, string[]>();
	const said = new Map<Page, string[]>();
	const requested: string[] = [];
	const seen: Seen[] = [];
	const listen = (to: Map<Page, string[]>, tab: Page, line: string) => {
		const list = to.get(tab) ?? [];
		list.push(line);
		to.set(tab, list);
	};
	const watch = (tab: Page) => {
		tab.on('pageerror', (e) => {
			errors.push({ tab: tabs.indexOf(tab), url: tab.url(), line: e.message });
			listen(said, tab, `error: ${e.message.split('\n')[0]}`);
		});
		tab.on('console', (m) => {
			if (m.type() === 'error' && m.text().includes(MESSAGE_PAGES))
				errors.push({ tab: tabs.indexOf(tab), url: tab.url(), line: m.text() });
			if (m.type() === 'error' || m.type() === 'warning')
				listen(said, tab, `${m.type() === 'error' ? 'error' : 'warn'}: ${m.text().split('\n')[0]}`);
		});
	};
	watch(page);
	if (OBSERVE !== undefined) {
		await context.exposeBinding('__sim_heard', ({ page: from }, line: string) =>
			listen(heard, from, line)
		);
		await context.addInitScript(ear);
		context.on('request', (req) => {
			const u = new URL(req.url());
			if (u.origin === new URL(page.url() === 'about:blank' ? req.url() : page.url()).origin)
				requested.push(
					`${tabs.indexOf(req.frame().page())} ${req.method()} ${u.pathname}${u.search}`
				);
		});
	}
	/** Looks at every tab once the world is at rest (OBSERVE). */
	const look = async (after: string): Promise<void> => {
		if (OBSERVE === undefined) return;
		const until = Date.now() + 5_000;
		do await pass(context, 500);
		while (flying > 0 && Date.now() < until);
		await pass(context, 2000);
		const each: TabSeen[] = [];
		for (const t of tabs)
			each.push({
				url: t.url(),
				// oxlint-disable-next-line ogygia/no-silent-failures -- a tab on the browser's error page, or between documents
				dom: await t
					.evaluate(`(${snapshot.toString()})(document)`)
					.then(String)
					.catch(() => ''),
				moves: (await moves(t)) ?? '',
				heard: (heard.get(t) ?? []).splice(0),
				said: (said.get(t) ?? []).splice(0)
			});
		seen.push({ after, tabs: each, requests: requested.splice(0) });
	};
	// LAYOUT SHIFT AND LONG TASKS: Chromium's observers, in every document (the others report none)
	const perf: PerfEntry[] = [];
	const chromium = context.browser()?.browserType().name() === 'chromium';
	if (chromium) {
		await context.exposeBinding('__sim_perf', ({ page: from }, e: Omit<PerfEntry, 'tab'>) => {
			perf.push({ ...e, tab: tabs.indexOf(from) } as PerfEntry);
		});
		await context.addInitScript(perf_watch);
	}
	// (the requests on the wire, every tab's)
	let flying = 0;
	context.on('request', () => flying++);
	context.on('requestfinished', () => flying--);
	context.on('requestfailed', () => flying--);
	await context.route('**/*', async (route: Route) => {
		const req = route.request();
		const tab = tabs.indexOf(req.frame().page());
		const u = new URL(req.url());
		const key = `${tab} ${req.method()} ${u.pathname}${u.search}`;
		const nth = counts.get(key) ?? 0;
		counts.set(key, nth + 1);
		const fault = p.wire?.find(
			(f) =>
				f.tab === tab &&
				f.method === req.method() &&
				f.path === `${u.pathname}${u.search}` &&
				f.nth === nth
		);
		if (fault?.kind === 'drop') return route.abort('failed');
		// (a body cut midway fails its read, as the simulator's does: the connection resets)
		if (fault?.kind === 'cut') return route.abort('connectionreset');
		return route.continue();
	});
	await context.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
	await page.goto('/');
	await pass(context, 2000);
	await look('first load');
	for (const [i, a] of p.plan.actions.entries()) {
		const tab = 'tab' in a ? tabs[a.tab % tabs.length] : page;
		// (what the visitor does next is input: a shift it causes is the visitor's, not a region's)
		if (chromium)
			// oxlint-disable-next-line ogygia/no-silent-failures -- a tab on the browser's error page has no observers
			await tab
				.evaluate(() => (window as unknown as { __sim_input?: () => void }).__sim_input?.())
				.catch(() => {});
		switch (a.kind) {
			case 'click':
				await nth_of(tab, LINKS, a.nth);
				break;
			case 'press':
				await nth_of(tab, BUTTONS, a.nth);
				break;
			case 'goto':
				await navigated(tab.goto(a.path));
				break;
			case 'back':
				await navigated(tab.goBack());
				break;
			case 'forward':
				await navigated(tab.goForward());
				break;
			case 'reload':
				await navigated(tab.reload());
				break;
			// (a tab opened behind: Playwright brings a new page to the front, so it loads shown here)
			case 'open':
			case 'background': {
				const t = await context.newPage();
				tabs.push(t);
				watch(t);
				await navigated(t.goto(a.path));
				break;
			}
			case 'offline':
			case 'online':
				await context.setOffline(a.kind === 'offline');
				break;
			case 'wait':
				await pass(context, a.ms);
				break;
			case 'deploy':
				info.annotations.push({
					type: 'not played',
					description: `action ${i + 1}: a deploy`
				});
				break;
			case 'away':
				// (no link: nothing done, as in the simulator)
				if (!(await nth_of(tab, LINKS, a.nth))) break;
				await pass(context, a.ms);
				await navigated(tab.goBack());
				break;
			case 'hover':
				await hover_nth(tab, a.nth);
				break;
			case 'eager':
				// (the document is in, still loading: the press comes before its first paint, or during
				// the wait for its critical resources)
				await navigated(tab.goto(a.path, { waitUntil: 'commit' }));
				if (eager_waits_for(p, i) === 'rest') await until_rest(context, tab, 10_000);
				else await pass(context, a.after);
				await nth_of(tab, BUTTONS, a.nth);
				break;
			case 'twice':
				if (!(await nth_of(tab, BUTTONS, a.nth))) break;
				await pass(context, a.after);
				await nth_of(tab, BUTTONS, a.nth);
				break;
			case 'hurry':
				if (!(await nth_of(tab, LINKS, a.nth))) break;
				await pass(context, a.after);
				await nth_of(tab, LINKS, a.next);
				break;
			case 'outage':
				if (a.during !== 'wait') await nth_of(tab, a.during === 'click' ? LINKS : BUTTONS, a.nth);
				await pass(context, a.after);
				await context.setOffline(true);
				await pass(context, a.lasts);
				await context.setOffline(false);
				break;
		}
		await pass(context, 1000);
		await look(`${i + 1} ${a.kind}`);
	}
	if (OBSERVE !== undefined) {
		const name = context.browser()?.browserType().name() ?? 'browser';
		const out: Observed = { app: p.app, seed: p.seed, gen: p.gen, plan: p.plan, by: name, seen };
		mkdirSync(OBSERVE, { recursive: true });
		writeFileSync(join(OBSERVE, `${basename(file, '.json')}.${name}.json`), JSON.stringify(out));
	}
	await context.setOffline(false);
	// AT REST, as the simulator's: nothing on the wire (a server's slow render takes real time,
	// which the page's clock does not move), then the clock run on (20 s real at most)
	const until = Date.now() + 20_000;
	do await pass(context, 1000);
	while (flying > 0 && Date.now() < until);
	await pass(context, 5000);
	// (as in the simulator, a tab the network failed may say why: a fault on one of its requests,
	// or the connection down, which here is every tab's)
	const offline = p.plan.actions.some((a) => a.kind === 'offline' || a.kind === 'outage');
	const faulted = (tab: number) => offline || (p.wire ?? []).some((f) => f.tab === tab);
	const { judged, excused } = judge_errors(errors, faulted);
	if (excused.length > 0)
		info.annotations.push({
			type: 'said on a faulted tab, or by an island that throws on purpose',
			description: excused.join('\n')
		});
	check('no page error, no coded error', judged.length === 0, judged.join('\n'));
	if (chromium) {
		// (a file is ogygia's when it is its runtime or holds its coded messages)
		const owned = new Map<string, boolean>();
		for (const e of perf)
			if (e.kind === 'task' && !owned.has(e.source)) {
				// oxlint-disable-next-line ogygia/no-silent-failures -- a source that cannot be fetched is judged by its URL alone
				const text = await context.request
					.get(e.source)
					.then((r) => r.text())
					.catch(() => '');
				owned.set(e.source, /\/og-runtime-/.test(e.source) || text.includes(MESSAGE_PAGES));
			}
		const { noted, failing } = judge_perf(perf, (u) => owned.get(u) === true);
		if (noted.length > 0)
			info.annotations.push({
				type: 'layout shift and long tasks',
				description: noted.join('\n')
			});
		check(
			'no layout shift from regions filling in, no long task in ogygia',
			failing.length === 0,
			failing.join('\n')
		);
	}
	for (const [i, t] of tabs.entries()) {
		const last = new Map<string, string>();
		for (const line of ((await moves(t)) ?? '').split('\n')) {
			const m = /^(\S+) \S+ -> (\S+)$/.exec(line);
			if (m) last.set(m[1], m[2]);
		}
		const held = [...last].filter(([, s]) => s.endsWith('ing'));
		check(
			`tab ${i}: every wait settled`,
			held.length === 0,
			held.map((h) => h.join(' ')).join(', ')
		);
	}
}
