import { watch_viewport } from './viewport.ts';
import { watch_turns } from './rules.ts';
import { clock, tasks, timers, type MachineGraph, type Stale } from '@ogygia/machine';
import { plainFlights } from '@ogygia/machine';
import type { Life } from '@ogygia/machine';
import { graph } from '@ogygia/machine';
import { passQueue } from '@ogygia/machine';
import { bug } from 'anumana/code';

const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

export type Turn = {
	el: Element;
	order: number;
	/** request order: breaks a tie between two turns of one region */
	seq: number;
	queued_at: number;
	resolve: () => void;
	/** in the viewport heap (true) or the other one; a heap entry that disagrees is stale */
	vis: boolean;
	done: boolean;
};

const SNAPSHOT_WAIT_MS = 48;
const HOLD_FOR_VIEWPORT_MS = 1000;

export class PendingTurns {
	count = 0;
	next_seq = 0;
	readonly heap_vis: Turn[] = [];
	readonly heap_rest: Turn[] = [];
	readonly turns_of: Map<Element, Turn[]> = new Map();
	readonly unsnapped: Turn[] = [];
	unsnapped_head = 0;
}
const P = new PendingTurns();

/** What the drain's pick rests on (`rule_turns_counted`, #1478): `count` is the turns held, none of
 *  them taken, each in the heap its snapshot names. Null when it holds. */
export function turns_counted(p: PendingTurns = P): string | null {
	const filed = new Set<Turn>([
		...p.heap_vis.filter((t) => t.vis),
		...p.heap_rest.filter((t) => !t.vis)
	]);
	let held = 0;
	for (const list of p.turns_of.values())
		for (const t of list) {
			held++;
			const entry = t.el.getAttribute('entry') ?? t.el.tagName;
			if (t.done) return `a taken turn of ${entry} is still held`;
			if (!filed.has(t))
				return `a turn of ${entry} is not in the ${t.vis ? 'viewport' : 'other'} heap its snapshot names`;
		}
	return held === p.count
		? null
		: `the scheduler counts ${p.count} pending turn(s) and holds ${held}`;
}
watch_turns(turns_counted);

const drain_definition = $machine<{ idle: {}; queued: {}; waiting: { at: number } }>()({
	name: 'hydrate-drain',
	initial: 'idle',
	steps: {
		idle: ['queued', 'waiting'],
		queued: ['idle'],
		waiting: ['queued']
	}
});
const drainer = $machine.$run(drain_definition);

/** The drain's machine as data (test/machine-steps.test.ts holds each step to where it is taken). */
export function drain_graph(): MachineGraph {
	return graph(drain_definition);
}
const order_of = new WeakMap<Element, number>();
let next_order = 0;
const in_viewport = new WeakMap<Element, boolean>();
const snapshot_of = new WeakMap<Element, () => void>();
class LoadingRegions {
	readonly all = new WeakSet<Element>();
	readonly on_screen = new Set<Element>();
}
const L = new LoadingRegions();

function sync_loading(el: Element): void {
	if (L.all.has(el) && in_viewport.get(el) === true) L.on_screen.add(el);
	else L.on_screen.delete(el);
}

function stop_loading(el: Element): boolean {
	L.on_screen.delete(el);
	return L.all.delete(el);
}

const before: (a: Turn, b: Turn) => boolean = $hot(function before(a: Turn, b: Turn): boolean {
	return a.order < b.order || (a.order === b.order && a.seq < b.seq);
});

const heap_push: (h: Turn[], t: Turn) => void = $hot(function heap_push(h: Turn[], t: Turn): void {
	let i = $hot.$allow('grow', h.push(t)) - 1;
	while (i > 0) {
		const p = (i - 1) >> 1;
		if (!before(h[i], h[p])) break;
		const up = h[i];
		h[i] = h[p];
		h[p] = up;
		i = p;
	}
});

const heap_pop: (h: Turn[]) => void = $hot(function heap_pop(h: Turn[]): void {
	const last = h.pop()!;
	if (!h.length) return;
	h[0] = last;
	for (let i = 0; ;) {
		const l = 2 * i + 1;
		const r = l + 1;
		let m = i;
		if (l < h.length && before(h[l], h[m])) m = l;
		if (r < h.length && before(h[r], h[m])) m = r;
		if (m === i) return;
		const down = h[i];
		h[i] = h[m];
		h[m] = down;
		i = m;
	}
});

const heap_top: (h: Turn[], vis: boolean) => Turn | undefined = $hot(function heap_top(
	h: Turn[],
	vis: boolean
): Turn | undefined {
	while (h.length && (h[0].done || h[0].vis !== vis)) heap_pop(h);
	return h[0];
});

function refile(el: Element): void {
	const vis = in_viewport.get(el) === true;
	for (const t of P.turns_of.get(el) ?? []) {
		if (t.vis === vis) continue;
		t.vis = vis;
		heap_push(vis ? P.heap_vis : P.heap_rest, t);
	}
}

function retire(t: Turn): void {
	t.done = true;
	P.count--;
	const list = P.turns_of.get(t.el)!;
	list.splice(list.indexOf(t), 1);
	if (!list.length) P.turns_of.delete(t.el);
}

// @why a MessageChannel post lands as a new task without the 4 ms clamp nested setTimeout calls carry (test: test/browser/yield-task.test.ts › without scheduler.yield, a chain of 100 hops pays no timer clamp)
class TaskHops {
	readonly channel = new MessageChannel();
	readonly waiting: Array<() => void> = [];
	constructor() {
		this.channel.port1.onmessage = () => this.waiting.shift()?.();
	}
	hop(resolve: () => void): void {
		this.waiting.push(resolve);
		this.channel.port2.postMessage(null);
	}
}
let hops: TaskHops | null = null;
export function yield_task(): Promise<void> {
	const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
	// @why scheduler.yield() continues at the yielding task's priority (test: test/browser/yield-task.test.ts › a yield uses scheduler.yield where the browser has it)
	if (s && typeof s.yield === 'function') return s.yield();
	return new Promise<void>((resolve) => (hops ??= new TaskHops()).hop(resolve));
}

/**
 * Run `fn` at background priority, off the current task: `scheduler.postTask` at 'background' where
 * it exists, else a macrotask. This orders MAIN-THREAD work only — it lets a pending render or input
 * task go first. It does not hold back the network: while the page's resources download the main
 * thread is idle, so a background task runs at once and an `import()` it starts competes with them.
 * Holding island code back until the page has painted is `after_document_painted`'s job.
 */
export function background_start(fn: () => void): void {
	B.starts.push(fn);
}

const BACKGROUND_BUDGET_MS = 30;

class BackgroundStarts {
	readonly starts = passQueue<() => void>({
		name: 'background starts',
		budget: { ms: BACKGROUND_BUDGET_MS, yield: post_background, defer: true },
		start: (fn) => fn()
	});
}
const B = new BackgroundStarts();

function post_background(fn: () => void): void {
	const s = (
		globalThis as {
			scheduler?: { postTask?: (cb: () => void, o?: { priority?: string }) => unknown };
		}
	).scheduler;
	if (s && typeof s.postTask === 'function') {
		try {
			s.postTask(fn, { priority: 'background' });
			return;
			// oxlint-disable-next-line ogygia/no-silent-failures -- an older postTask throws on the priority: the macrotask below runs it
		} catch {}
	}
	// oxlint-disable-next-line ogygia/owned-effects -- the process's one background drain (out while its queue drains), one task: it ends itself, and a start queued in it belongs to whoever queued it
	timers.after(fn, 0);
}

const document_painted = plainFlights({ name: 'document painted', run: () => until_painted() });

/**
 * Resolves once the document is parsed AND painted: after `DOMContentLoaded`, then one rendered
 * frame. This is the moment SvelteKit starts hydrating (its start runs from a deferred module
 * script, so never before DOMContentLoaded), and an island's wake starts no earlier: the runtime
 * boots from a module script that runs BEFORE DOMContentLoaded — the app's other deferred scripts
 * may still be executing and the first paint (and its LCP image) not yet happened — and an island
 * `import()` started there takes bandwidth from both.
 *
 * `readyState` cannot tell "DOMContentLoaded fired" from "about to fire" (it reads `interactive` for
 * both), so the navigation timing entry decides; `load` backs up the listener where there is none.
 * A hidden document paints no frame (`requestAnimationFrame` never fires there) — nothing to protect,
 * so it waits one task instead. Once resolved it stays resolved: a late region (SPA swap, a hole's
 * answer) passes straight through.
 */
export function after_document_painted(): Promise<void | Stale> {
	return document_painted.get();
}
function until_painted(): Promise<void> {
	return new Promise<void>((resolve) => {
		if (typeof document === 'undefined') return resolve();
		const painted = () => {
			if (document.visibilityState === 'hidden' || typeof requestAnimationFrame !== 'function')
				// oxlint-disable-next-line ogygia/owned-effects -- the document's paint gate, one task, once per document
				timers.after(resolve, 0);
			// oxlint-disable-next-line ogygia/owned-effects -- the document's paint gate, one frame and one task, once per document
			else tasks.frame(() => timers.after(resolve, 0));
		};
		if (dom_content_loaded()) return painted();
		let done = false;
		const once = () => {
			if (done) return;
			done = true;
			document.removeEventListener('DOMContentLoaded', once);
			removeEventListener('load', once);
			painted();
		};
		// oxlint-disable-next-line ogygia/owned-effects -- the document's paint gate, once per document: the first of the two takes both off
		document.addEventListener('DOMContentLoaded', once);
		// oxlint-disable-next-line ogygia/owned-effects -- the document's paint gate, once per document: the first of the two takes both off
		addEventListener('load', once);
	});
}

function dom_content_loaded(): boolean {
	if (document.readyState === 'complete') return true;
	if (document.readyState === 'loading') return false;
	const nav = (typeof performance !== 'undefined' &&
		performance.getEntriesByType?.('navigation')[0]) as PerformanceNavigationTiming | undefined;
	return !!nav && nav.domContentLoadedEventEnd > 0;
}

/** Test seam: forget the resolved gate (a test that fakes a fresh document). */
export function reset_document_painted(): void {
	document_painted.drop(() => true);
}

/**
 * Register a region with the scheduler at connect: stamp its order, start its viewport snapshot.
 * Cheap on purpose (a stamp and an `observe`) — connect runs for every region in one task. The
 * snapshot is `owner`'s (the region's lifetime in the page): it stops at the region's turn, or when
 * the owner ends.
 */
export function register_region(el: Element, owner: Life): void {
	if (!order_of.has(el)) order_of.set(el, next_order++);
	if (snapshot_of.has(el) || owner.closed) return;
	const stop = watch_viewport(el, '0px', (intersecting) => {
		in_viewport.set(el, intersecting);
		sync_loading(el);
		refile(el);
		if (P.count) schedule_drain();
	});
	snapshot_of.set(el, stop);
	owner.on_close(unsnap, el, stop);
}

function unsnap(el: Element, stop: () => void): void {
	if (snapshot_of.get(el) === stop) stop_snapshot(el);
}

/**
 * Drop a region from the scheduler (disconnect): its snapshot stops and any pending turn is handed
 * out at once — the waiting hydrate step then sees `isConnected === false` and stands down (or, if
 * the element was re-attached meanwhile, runs — exactly what an un-scheduled wait would have done).
 */
export function unregister_region(el: Element): void {
	stop_snapshot(el);
	in_viewport.delete(el);
	stop_loading(el);
	const list = P.turns_of.get(el);
	if (!bug('leave_keeps_turn') && list) {
		for (const turn of list.slice().reverse()) {
			retire(turn);
			turn.resolve();
		}
	}
	if (P.count) schedule_drain();
}

function stop_snapshot(el: Element): void {
	const stop = snapshot_of.get(el);
	if (stop === undefined) return;
	snapshot_of.delete(el);
	stop();
}

/** The island's module is in flight: a viewport island here holds ready islands below the fold. */
export function hydrate_started(el: Element): void {
	L.all.add(el);
	sync_loading(el);
}

/** The hydrate attempt is over (turn taken, or it never got there — no entry, a failed import). */
export function hydrate_settled(el: Element): void {
	if (!stop_loading(el)) return;
	if (P.count) schedule_drain();
}

/**
 * Wait for this region's turn. Resolves in a task of its own, after every region ahead of it in
 * priority has had its task. Call it when the island can hydrate right now (module loaded) — the
 * continuation after the `await` IS the turn: keep the whole synchronous hydrate step in it.
 */
export function hydrate_turn(el: Element): Promise<void> {
	return new Promise<void>((resolve) => {
		const turn: Turn = {
			el,
			order: order_of.get(el) ?? (order_of.set(el, next_order), next_order++),
			seq: P.next_seq++,
			queued_at: now(),
			resolve,
			vis: in_viewport.get(el) === true,
			done: false
		};
		P.count++;
		heap_push(turn.vis ? P.heap_vis : P.heap_rest, turn);
		const list = P.turns_of.get(el);
		if (list) list.push(turn);
		else P.turns_of.set(el, [turn]);
		if (!in_viewport.has(el)) P.unsnapped.push(turn);
		if (!bug('ask_no_drain')) schedule_drain();
	});
}

const now = clock.mono;

function schedule_drain(): void {
	if (drainer.$kind === 'queued') return;
	drainer.$go('queued');
	// oxlint-disable-next-line typescript/no-floating-promises -- a task hop never rejects, and the drain it starts is the drainer machine's own (queued until it runs)
	yield_task().then(drain);
}

function drain_after(ms: number): void {
	const at = now() + Math.max(1, ms);
	drainer.$go('waiting', { at });
	if (!bug('hold_forever')) drainer.visit().later(schedule_drain, Math.max(1, ms));
}

function first_unsnapped(t: number): Turn | undefined {
	while (P.unsnapped_head < P.unsnapped.length) {
		const p = P.unsnapped[P.unsnapped_head];
		if (!p.done && !in_viewport.has(p.el) && SNAPSHOT_WAIT_MS - (t - p.queued_at) > 0) return p;
		P.unsnapped_head++;
	}
	P.unsnapped.length = P.unsnapped_head = 0;
	return undefined;
}

class HeldTurns {
	held = false;
	pick: Element | null = null;
}
const H = /* @__PURE__ */ new HeldTurns();

/** Rules builds: from now on the drain gives no turn (`held`) but the one `give_turn` names; or,
 *  let go, it drains as ever. */
export const hold_turns: (held: boolean) => void = $rules(function hold_turns(held: boolean): void {
	H.held = held;
	H.pick = null;
	if (!held && P.count) schedule_drain();
});

/** Rules builds, turns held: the drain's next run gives `el`'s first turn, if it has one, as it
 *  gives any turn. */
export const give_turn: (el: Element) => void = $rules(function give_turn(el: Element): void {
	H.pick = el;
	schedule_drain();
});

/** Does `el` wait for its turn now? */
export function turn_waiting(el: Element): boolean {
	return P.turns_of.has(el);
}

/** Is `el`'s island's code in flight, holding the islands below the fold (`hydrate_started`)? */
export function turn_loading(el: Element): boolean {
	return L.all.has(el);
}

function drain(): void {
	drainer.$go('idle');
	if (!P.count) return;
	let turn: Turn;
	if (RULES && H.held) {
		const picked = H.pick === null ? undefined : P.turns_of.get(H.pick)?.[0];
		H.pick = null;
		if (picked === undefined) return;
		turn = picked;
	} else {
		const t = now();
		const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
		if (!hidden) {
			const p = first_unsnapped(t);
			if (p) return drain_after(SNAPSHOT_WAIT_MS - (t - p.queued_at));
		}
		turn = (
			bug('rest_first')
				? (heap_top(P.heap_rest, false) ?? heap_top(P.heap_vis, true))
				: (heap_top(P.heap_vis, true) ?? heap_top(P.heap_rest, false))
		)!;
		if (!hidden && !turn.vis && L.on_screen.size) {
			const left = HOLD_FOR_VIEWPORT_MS - (t - turn.queued_at);
			if (left > 0) return drain_after(left);
		}
		heap_pop(turn.vis ? P.heap_vis : P.heap_rest);
	}
	retire(turn);
	stop_loading(turn.el);
	stop_snapshot(turn.el);
	turn.resolve();
	if (bug('two_per_task')) {
		const next = heap_top(P.heap_vis, true) ?? heap_top(P.heap_rest, false);
		if (next) {
			heap_pop(next.vis ? P.heap_vis : P.heap_rest);
			retire(next);
			next.resolve();
		}
	}
	if (P.count) schedule_drain();
}

/** Test seam: is a hydration turn queued or being drained right now? */
export function schedule_idle(): boolean {
	return P.count === 0 && drainer.$kind !== 'queued';
}
