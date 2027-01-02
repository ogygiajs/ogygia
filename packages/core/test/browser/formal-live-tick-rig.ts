/**
 * THE LIVE TICK RIG: the real live region element (src/runtime/core.ts `applyLive`,
 * `#live_put_back` and `#teardown`, and src/runtime/live-program.ts: its live machine, its
 * subscription at its address, its painted order) over the real frame store, driven along the
 * design LiveTick (internal/formal/designs/LiveTick.tla), one step at a time, over every step of its
 * graph at the rig's sizes, and compared with the design after each (internal/notes/FORMAL.md,
 * "Rigs: the code walked along a design").
 *
 * Each walk has a frame store of its own and one live region of its own, on the page from the
 * start. The app's steps are real: a value handed to the region (`applyLive`), as transport hands
 * one: written to the store at its address with its data version first, its order kept with it;
 * a value with no address; an interactive value, whose island is the rig's probe; an answer written
 * at an address (`write`, as a command's region does); the region taken off the page and put back.
 * The island's code is the rig's own entry (`/@formal-rig/<gate>.js`, one per walk), which waits on
 * a gate the rig opens at the design's step (its code lands); what it runs does nothing more.
 *
 * What it compares, after each step: whether the region is on the page, its live machine, what it
 * shows (the answer of a write, by the design's stamp; the island's markup; or nothing), the
 * subscriptions at each address (the store's watchers there: this region is the only one), whether
 * the island is mounted (its probe's mounts less its unmounts), and whether its code was asked for.
 * An error said or thrown is a difference.
 */
import { inject, vi } from 'vitest';
import { observe, scope, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { _reset, stamp, write } from '../_frames.ts';
import { from_b64 } from './b64.ts';
import { rig_arrival, rig_gate, rig_on_call } from './fixtures/rig-hooks.ts';
import { say_took, tick, type Plan, type State } from './formal-rig-plans.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { frameAddress, type FrameOrder } from '../../src/frame.ts';
import { watcher_count } from '../../src/ref-watch.ts';

export const NAME = 'LiveTick';

/** How long the code may take to show what the design's step leads to before the walk fails. */
const FAIL_AFTER_MS = 5000;
/** How long the island's entry may take to arrive once asked for: a busy runner's dev server can
 *  take seconds over a module it transforms the first time. */
const ARRIVE_MS = 60_000;

/** This page's own prefix to its walks' entries, so two rig files in one run never share one. */
const PAGE = crypto.randomUUID().slice(0, 8);

type Face = { addr: string; id: number };
type Value = { kind: string; addr: string; v: number; d: number; id: number };
type Stored = { v: number; d: number; id: number };

type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
		url?: string;
		hydrate?: string;
		written?: FrameOrder;
	}): Promise<void>;
};

let walk_no = 0;
const url_of = (a: string) =>
	`/__ogygia__?id=lt${PAGE}${String(walk_no).padStart(8, '0')}${a}&props=W3t9XQ&exp=9999999999&sig=stub`;
const address_of = (a: string) => frameAddress(url_of(a));
const gate_of = () => `lt-${PAGE}-${walk_no}`;
const html_of = (addr: string, id: number) => `<p data-face="${id}">${addr}:${id}</p>`;
const SERVER = from_b64(inject('rig_render_b64'));

let said: unknown[][] = [];
let uncaught: unknown[] = [];
let live_now = 'idle';
let mounted = 0;
let asked = false;
let setup: Scope = scope();

/** Hears the code's words and its moves, counts the probe's mounts, and boots the runtime. */
export async function rig_setup(): Promise<void> {
	setup = scope();
	await import('../../src/runtime/hydrate-core.ts');
	for (const channel of ['error', 'warn'] as const)
		patch(
			setup,
			console,
			channel,
			() =>
				(...args: unknown[]) =>
					void said.push([channel, ...args])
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
	setup.defer(
		observe((name, _from, to) => {
			if (to !== undefined && name === 'live-region') live_now = (to as { kind: string }).kind;
		})
	);
	rig_on_call((code) => {
		if (code !== 'mount') return undefined;
		mounted++;
		return () => {
			mounted--;
		};
	});
	setup.defer(() => rig_on_call(null));
	bootDev();
}

export function rig_teardown(): void {
	setup.close();
	document.body.replaceChildren();
	_reset();
	vi.restoreAllMocks();
}

/** What the region shows: the answer of a write (its stamp), the island's markup, or nothing. */
function face(el: Element): string {
	const answer = el.querySelector('[data-face]');
	if (answer !== null) return answer.getAttribute('data-face')!;
	if (el.querySelector('[data-rig]') !== null) return 'island';
	return el.children.length === 0 && (el.textContent ?? '').trim() === ''
		? 'empty'
		: `other: ${el.innerHTML}`;
}

const ADDRESSES = ['a1', 'a2'];

/** What the design says the code shows in `t`. */
function wanted(t: State) {
	const f = t.face as Face;
	const subs = t.subs as Record<string, number>;
	return {
		in: t.dom === 'in',
		live: t.live as string,
		face: f.addr === 'island' || f.addr === 'empty' ? f.addr : String(f.id),
		subs: ADDRESSES.map((a) => subs[a]),
		island: (t.island as boolean) ? 1 : 0,
		asked: t.code !== 'none'
	};
}

/** What the code shows. */
function seen(el: Element) {
	return {
		in: el.isConnected,
		live: live_now,
		face: face(el),
		subs: ADDRESSES.map((a) => watcher_count(`frame:${address_of(a)}`)),
		island: mounted,
		asked
	};
}

type Step =
	| { kind: 'leaves' | 'puts_back' | 'island' | 'plain' | 'lands' }
	| { kind: 'tick' | 'writes'; a: string; d: number };

/** The design's step from `s` to `t`. */
function step_of(s: State, t: State): Step {
	if (s.dom !== t.dom) return { kind: t.dom === 'in' ? 'puts_back' : 'leaves' };
	if (s.code === 'asked' && t.code === 'landed') return { kind: 'lands' };
	if ((t.islands as number) > (s.islands as number)) return { kind: 'island' };
	const val = t.val as Value;
	const n = t.stamps as number;
	if (n > (s.stamps as number) && val.id === n)
		return val.kind === 'plain' ? { kind: 'plain' } : { kind: 'tick', a: val.addr, d: val.d };
	const before = s.store as Record<string, Stored>;
	const after = t.store as Record<string, Stored>;
	const kept = ADDRESSES.find((a) => after[a]!.id !== before[a]!.id);
	if (kept !== undefined) return { kind: 'writes', a: kept, d: after[kept]!.d };
	const dropped = (a: string): number | undefined => {
		const held = before[a]!;
		for (let d = 1; d <= held.d; d++) if (d < held.d || n <= held.v) return d;
		return undefined;
	};
	for (const a of ADDRESSES) {
		const d = dropped(a);
		if (d !== undefined) return { kind: 'writes', a, d };
	}
	throw new Error(
		`formal rig: no step of LiveTick leads from ${JSON.stringify(s)} to ${JSON.stringify(t)}`
	);
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** Waits until the code shows `want`, a task at a time, then a few tasks more; what differed, or
 *  null. `slow`: a step whose code may first have to arrive. */
async function shows(
	el: Element,
	want: ReturnType<typeof wanted>,
	slow: boolean
): Promise<string | null> {
	const expected = JSON.stringify(want);
	const t0 = performance.now();
	const limit = slow ? ARRIVE_MS : FAIL_AFTER_MS;
	let got = JSON.stringify(seen(el));
	while (got !== expected && performance.now() - t0 < limit) {
		await tick();
		got = JSON.stringify(seen(el));
	}
	for (let i = 0; i < 4 && got === expected; i++) {
		await tick();
		got = JSON.stringify(seen(el));
	}
	if (said.length > 0) return `the code said ${JSON.stringify(said)}`;
	if (uncaught.length > 0) return `uncaught ${String(uncaught[0])}`;
	return got === expected ? null : `the code shows ${got}, the design ${expected}`;
}

/** Walks one walk of `plan`; what differed, or null. */
async function walk(plan: Plan, path: number[], w: number): Promise<string | null> {
	const S = (i: number) => plan.states[path[i]!]!;
	walk_no = w;
	_reset();
	said = [];
	uncaught = [];
	live_now = 'idle';
	mounted = 0;
	asked = false;
	const gate = gate_of();
	const entry = `/@formal-rig/${gate}.js`;
	void rig_arrival(gate).promise.then(() => (asked = true));
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.replaceChildren(el);
	let opened = false;
	const value = (a: string, n: number, d: number) => {
		const order = { v: stamp(), d };
		write({ a: address_of(a), ...order, html: html_of(a, n) });
		return order;
	};
	try {
		const d0 = await shows(el, wanted(S(0)), false);
		if (d0 !== null) return `walk ${w}, its start: ${d0}`;
		for (let i = 1; i < path.length; i++) {
			const s = S(i - 1);
			const t = S(i);
			const step = step_of(s, t);
			const n = t.stamps as number;
			switch (step.kind) {
				case 'tick': {
					const written = value(step.a, n, step.d);
					void el.applyLive({
						id: `lt-${w}-${n}`,
						module: '',
						props: {},
						html: html_of(step.a, n),
						url: url_of(step.a),
						written
					});
					break;
				}
				case 'plain':
					void el.applyLive({
						id: `lt-${w}-${n}`,
						module: '',
						props: {},
						html: html_of('none', n)
					});
					break;
				case 'island':
					void el.applyLive({
						id: `lt-${w}-island`,
						module: entry,
						props: {},
						html: SERVER,
						hydrate: 'load'
					});
					break;
				case 'writes':
					write({ a: address_of(step.a), v: stamp(), d: step.d, html: html_of(step.a, n) });
					break;
				case 'leaves':
					el.remove();
					break;
				case 'puts_back':
					document.body.append(el);
					break;
				case 'lands':
					opened = true;
					rig_gate(gate).resolve();
					break;
			}
			const slow = step.kind === 'island' || step.kind === 'lands' || step.kind === 'puts_back';
			const d = await shows(el, wanted(t), slow);
			if (d !== null) return `walk ${w}, step ${i} (${describe_step(step)}): ${d}`;
		}
		return null;
	} finally {
		el.remove();
		if (!opened) rig_gate(gate).resolve();
		await tick();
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
					.map(
						(s, i) =>
							`  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[s]!))}`
					);
				out.push([d, 'the walk:', ...steps].join('\n'));
				if (stop_at_first) break;
			}
		}
	} finally {
		await say_took(took, step_counts);
	}
	return out;
}
