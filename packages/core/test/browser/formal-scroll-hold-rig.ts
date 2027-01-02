/**
 * THE SCROLL HOLD RIG: the real `hold_scroll` (src/runtime/router-nav.ts) driven along the design
 * ScrollHold (internal/formal/designs/ScrollHold.tla), one step at a time, over every step of its
 * graph, and compared with the design after each (internal/notes/FORMAL.md, "Rigs: the code walked
 * along a design").
 *
 * Each walk builds a page: the islands above the saved place the design starts with (regions that
 * wake on load, not yet hydrated, with no height), and a block below them whose height lets the page
 * scroll 600 px (short of the saved 1200) or 2000. It scrolls to the top and calls `hold_scroll`
 * for 1200 with a visit of its own, as a Back or Forward does once its page went in. The browser's
 * own steps are the rig's, each fired on the design's step: the realm's timers and frame callbacks
 * are held, never started; `ResizeObserver` is one whose callback the rig calls; and the browser's
 * own scroll events never reach the page (a listener ahead of every other stops them), so the hold
 * hears a scroll only as the design's step dispatches one. The page's own steps are real: its
 * block grows, an island says `ogygia:hydrated`, the app calls `scrollTo`, the visitor's pointer
 * goes down, the visit closes.
 *
 * What it compares, after each step: where the page is, the browser's anchoring, the timers pending
 * (by their delay), the frame callbacks pending, whether an observer watches, and the listeners the
 * hold has on the window and the document. Expected values are the design's. Nothing waits: every
 * step is a call.
 */
import { scope, lifeOf, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { say_took, tick, type Plan, type State } from './formal-rig-plans.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { hold_scroll, SCROLL_HOLD_MS } from '../../src/runtime/router-nav.ts';

export const NAME = 'ScrollHold';

const SAVED = 1200;
const AT: Readonly<Record<string, number>> = { app: 300, clamp: 600, saved: SAVED };
const ROOM: Readonly<Record<number, number>> = { 1: 600, 2: 2000 };
const HELD_TYPES: ReadonlySet<string> = new Set([
	'wheel',
	'touchstart',
	'pointerdown',
	'keydown',
	'scroll',
	'ogygia:hydrated'
]);

type Timer = { fn: () => void; ms: number; done: boolean };
type Frame = { fn: (t: number) => void; done: boolean };
type Observer = { cb: ResizeObserverCallback; on: boolean; self: ResizeObserver };
type Heard = { target: EventTarget; type: string; fn: unknown; capture: boolean };

let timers: Timer[] = [];
let frames: Frame[] = [];
let observers: Observer[] = [];
let listening: Heard[] = [];
let setup: Scope = scope();

/** Keeps the browser's own scroll events from the page for the file's run. */
export function rig_setup(): void {
	setup = scope();
	init(link_boot());
	const stop = (e: Event) => {
		if (e.isTrusted) e.stopImmediatePropagation();
	};
	addEventListener('scroll', stop, { capture: true });
	setup.defer(() => removeEventListener('scroll', stop, { capture: true }));
}

export function rig_teardown(): void {
	setup.close();
}

/** The realm's timers, frames, observers and listeners as the rig's while `walk` is open. */
function fake(walk: Scope): void {
	patch(
		walk,
		window,
		'setTimeout',
		() =>
			((fn: () => void, ms?: number) => {
				const t: Timer = { fn, ms: Number(ms ?? 0), done: false };
				timers.push(t);
				return t;
			}) as never
	);
	for (const clear of ['clearTimeout', 'clearInterval'] as const)
		patch(
			walk,
			window,
			clear,
			() =>
				((t: Timer | undefined) => {
					if (t) t.done = true;
				}) as never
		);
	patch(walk, window, 'requestAnimationFrame', () => (fn: FrameRequestCallback) => {
		frames.push({ fn, done: false });
		return frames.length;
	});
	patch(walk, window, 'cancelAnimationFrame', () => (id: number) => {
		const f = frames[id - 1];
		if (f) f.done = true;
	});
	patch(
		walk,
		window,
		'ResizeObserver',
		() =>
			class {
				readonly #o: Observer;
				constructor(cb: ResizeObserverCallback) {
					this.#o = { cb, on: false, self: this as unknown as ResizeObserver };
					observers.push(this.#o);
				}
				observe(): void {
					this.#o.on = true;
				}
				unobserve(): void {
					this.#o.on = false;
				}
				disconnect(): void {
					this.#o.on = false;
				}
			} as never
	);
	for (const target of [window, document] as EventTarget[]) {
		patch(
			walk,
			target,
			'addEventListener',
			(add) =>
				function (this: EventTarget, type: string, fn: unknown, options?: unknown) {
					if (!HELD_TYPES.has(type) || typeof fn !== 'function')
						return add.call(this, type, fn as EventListener, options as AddEventListenerOptions);
					const o = (typeof options === 'object' ? options : { capture: options }) as
						| AddEventListenerOptions
						| undefined;
					const h: Heard = { target: this, type, fn, capture: o?.capture === true };
					listening.push(h);
					const once = o?.once === true;
					const wrapped = function (this: unknown, e: Event) {
						if (once) listening = listening.filter((x) => x !== h);
						return (fn as (e: Event) => unknown).call(this, e);
					};
					(h as { wrapped?: unknown }).wrapped = wrapped;
					return add.call(this, type, wrapped as EventListener, options as AddEventListenerOptions);
				}
		);
		patch(
			walk,
			target,
			'removeEventListener',
			(remove) =>
				function (this: EventTarget, type: string, fn: unknown, options?: unknown) {
					const capture =
						typeof options === 'object'
							? (options as EventListenerOptions | null)?.capture === true
							: options === true;
					const h = listening.find(
						(x) => x.target === this && x.type === type && x.fn === fn && x.capture === capture
					);
					if (h === undefined)
						return remove.call(this, type, fn as EventListener, options as EventListenerOptions);
					listening = listening.filter((x) => x !== h);
					return remove.call(
						this,
						type,
						(h as { wrapped?: unknown }).wrapped as EventListener,
						options as EventListenerOptions
					);
				}
		);
	}
}

/** The page the walk starts on: the islands in `asleep` above, then a block of `room`'s height. */
function page(asleep: readonly string[], room: number, walk: Scope): HTMLElement {
	const root = document.createElement('div');
	root.innerHTML = `${asleep
		.map(
			(r) =>
				`<ogygia-region entry="/never-loaded.js" wake="load" data-rig="${r}"><div style="height: 0; overflow: hidden">${r}</div></ogygia-region>`
		)
		.join('')}<div data-block></div>`;
	document.body.prepend(root);
	walk.defer(() => root.remove());
	grow_to(root, room);
	return root;
}

/** Sets the block's height so the page scrolls `ROOM[room]` px. */
function grow_to(root: HTMLElement, room: number): void {
	const block = root.querySelector<HTMLElement>('[data-block]')!;
	let height = ROOM[room]! + innerHeight;
	for (let i = 0; i < 3; i++) {
		block.style.height = `${height}px`;
		height -= document.documentElement.scrollHeight - innerHeight - ROOM[room]!;
	}
	block.style.height = `${height}px`;
}

/** What the design says the code shows in `s`. */
function wanted(s: State) {
	const open = s.open as boolean;
	return {
		y: AT[s.y as string],
		anchor: s.anchor as string,
		timers: open ? (s.zero ? [0, SCROLL_HOLD_MS] : [SCROLL_HOLD_MS]) : [],
		frames: s.frame ? 1 : 0,
		observing: open,
		listening: open ? HELD_TYPES.size : 0
	};
}

/** What the code shows. */
function seen() {
	return {
		y: Math.round(scrollY),
		anchor: document.documentElement.style.overflowAnchor === 'none' ? 'off' : 'on',
		timers: timers
			.filter((t) => !t.done)
			.map((t) => t.ms)
			.sort((a, b) => a - b),
		frames: frames.filter((f) => !f.done).length,
		observing: observers.some((o) => o.on),
		listening: listening.length
	};
}

/** The step from `s` to `t`, by what it changed. */
function step_of(s: State, t: State): string {
	if (t.room !== s.room) return 'grow';
	const gone = (s.asleep as string[]).filter((r) => !(t.asleep as string[]).includes(r));
	if (gone.length > 0) return `wake ${gone[0]}`;
	if (t.visitor && !s.visitor) return 'input';
	if (t.left && !s.left) return 'leave';
	if (t.y === 'app' && s.y !== 'app') return 'app scroll';
	if (t.why !== s.why)
		return t.why === 'scroll' ? 'scroll' : t.why === 'settled' ? 'zero' : 'deadline';
	if (s.frame && !t.frame) return 'frame';
	if (s.resized && !t.resized) return 'resize';
	if (s.scrolled && !t.scrolled) return 'scroll';
	if (t.rounds !== s.rounds) return 'deadline';
	return `no step (${JSON.stringify(s)} to ${JSON.stringify(t)})`;
}

/** Calls each observer that watches. */
function observe_all(): void {
	for (const o of observers.filter((x) => x.on)) o.cb([], o.self);
}

/** Runs the timers pending of delay `ms`. */
function fire(ms: number): string | null {
	const due = timers.filter((t) => !t.done && t.ms === ms);
	if (due.length === 0) return `no timer of ${ms} ms is pending`;
	for (const t of due) {
		t.done = true;
		t.fn();
	}
	return null;
}

/** Walks one walk of `plan`; what differed, or null. */
function walk(plan: Plan, path: number[], w: number): string | null {
	const S = (i: number) => plan.states[path[i]!]!;
	timers = [];
	frames = [];
	observers = [];
	listening = [];
	const walk_scope = scope();
	const label = (i: number) =>
		i === 0 ? `walk ${w}, its start` : `walk ${w}, step ${i} (${step_of(S(i - 1), S(i))})`;
	const compare = (i: number): string | null => {
		const got = seen();
		const want = wanted(S(i));
		return JSON.stringify(got) === JSON.stringify(want)
			? null
			: `${label(i)}: the code shows ${JSON.stringify(got)}, the design ${JSON.stringify(want)}`;
	};
	try {
		const s0 = S(0);
		const root = page(s0.asleep as string[], s0.room as number, walk_scope);
		scrollTo(0, 0);
		fake(walk_scope);
		const visit = scope();
		walk_scope.defer(() => visit.close());
		hold_scroll({ x: 0, y: SAVED }, lifeOf(visit));
		const d0 = compare(0);
		if (d0 !== null) return d0;
		for (let i = 1; i < path.length; i++) {
			const s = S(i - 1);
			const step = step_of(s, S(i));
			let found: string | null = null;
			if (step === 'grow') grow_to(root, 2);
			else if (step.startsWith('wake ')) {
				const r = root.querySelector(`[data-rig="${step.slice(5)}"]`)!;
				r.setAttribute('data-hydrated', '');
				r.dispatchEvent(new CustomEvent('ogygia:hydrated', { bubbles: true }));
			} else if (step === 'input') dispatchEvent(new Event('pointerdown'));
			else if (step === 'leave') visit.close();
			else if (step === 'app scroll') scrollTo(0, AT.app!);
			else if (step === 'scroll') dispatchEvent(new Event('scroll'));
			else if (step === 'frame') {
				const due = frames.filter((f) => !f.done);
				for (const f of due) {
					f.done = true;
					f.fn(performance.now());
				}
				if (s.resized) observe_all();
			} else if (step === 'resize') observe_all();
			else if (step === 'zero') found = fire(0);
			else if (step === 'deadline') found = fire(SCROLL_HOLD_MS);
			else return `${label(i)}: the rig takes no such step`;
			if (found !== null) return `${label(i)}: ${found}`;
			const d = compare(i);
			if (d !== null) return d;
		}
		return null;
	} finally {
		walk_scope.close();
		scrollTo(0, 0);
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
			const d = walk(plan, path, from + n);
			took.push(performance.now() - t0);
			step_counts.push(path.length - 1);
			if (d !== null) {
				const steps = path
					.slice(1)
					.map((s, i) => `  ${i + 1}. ${step_of(plan.states[path[i]!]!, plan.states[s]!)}`);
				out.push([d, 'the walk:', ...steps].join('\n'));
				if (stop_at_first) break;
			}
			if (n % 50 === 49) await tick();
		}
	} finally {
		await say_took(took, step_counts);
	}
	return out;
}
