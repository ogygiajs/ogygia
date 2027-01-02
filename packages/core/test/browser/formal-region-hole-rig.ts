/**
 * THE REGION HOLE RIG: the real region element (src/runtime/core.ts: its hole and hole-answer
 * machines, its binding to an address, its fetch and its failures) over the real frame store,
 * driven along the design RegionHole (internal/formal/designs/RegionHole.tla), one step at a time,
 * over every step of its graph at the rig's sizes, and compared with the design after each
 * (internal/notes/FORMAL.md, "Rigs: the code walked along a design").
 *
 * Each walk has a frame store of its own and one hole of its own, `wake`less and `when="interaction"`,
 * so its schedule fires only at the design's step: a press inside it (a person's input, a real
 * pointer resting over it among them, is held while the rig walks). The hole sits in a static
 * held region (a live region with no island), whose tick re-mints it, as a refresh does: the tick's
 * markup carries the hole at its new address, and the live program moves it there. The app's
 * steps are real: the hole put in the region and taken out, a press, a tick, and an answer written
 * at its address (`write`, as a twin, a batch or a command does). The world's steps are the rig's:
 * every request is held until the design lands it (an answer, a 204, a 500, or a whole document,
 * which the hole refuses), and a request called off rejects as the browser rejects it. The page's
 * retries are the rig's too (PageRetry.tla is their design): a hole that waits for the page's try
 * waits until the design's step tries (`true`) or gives it up (`false`).
 *
 * What it compares, after each step: whether the hole is in the page, its hole machine (and its
 * tries while armed, fetching or retrying), its hole-answer machine, what it shows (its fallback,
 * or the answer of an address), the addresses asked for in order, the requests still out (only the
 * hole's own: one it no longer waits on was called off), whether it waits for the page's try, and
 * how many times its failure was told (`holeFailed`, the coded failure, against each time the
 * design's `told` turns true). An error said or thrown is a difference.
 */
import { vi } from 'vitest';
import { observe, scope, type Scope } from '@ogygia/machine';
import { patch } from '../_patch.ts';
import { subscribe_realms } from '../_hooks.ts';
import { _reset, stamp, write } from '../_frames.ts';
import { say_took, tick, type Plan, type State } from './formal-rig-plans.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { frameAddress } from '../../src/frame.ts';
import { KEEP_FALLBACK_HTML } from '../../src/keep-fallback-marker.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import type { PageRetries } from '../../src/runtime/hole-retries.ts';
import type { ClientRealm } from '../../src/runtime/client-plugins.ts';
import type { HoleFailedEvent } from '../../src/contract/runtime-hooks.ts';

export const NAME = 'RegionHole';

/** How long the code may take to show what the design's step leads to before the walk fails. */
const FAIL_AFTER_MS = 5000;

type Fetch = { state: string; addr: string; visit: number; beaten: boolean };
type Shown = { addr: string; visit: number };
const fetches_of = (s: State) => Object.values(s.fetch as Record<string, Fetch>);

let walk_no = 0;
const endpoint = (a: string) =>
	`/__ogygia__?id=hole${String(walk_no).padStart(8, '0')}&props=${a}&exp=9999999999&sig=stub`;
const addr_of = (url: string) => new URL(url, location.href).searchParams.get('props') ?? '?';
const hole_markup = (a: string) =>
	`<ogygia-region render="defer" when="interaction" endpoint="${endpoint(a)}"><p data-fallback>loading</p></ogygia-region>`;
const answer_html = (a: string) => `<p data-answer="${a}">${a}</p>`;
const html = (body: string) =>
	new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });

/** What a fetch the design lands answers with. */
const RESPONSES: Record<string, (a: string) => Response> = {
	answered: (a) => html(answer_html(a)),
	kept: () => new Response(null, { status: 204 }),
	failed: () => new Response('busy', { status: 500 }),
	refused: () => html('<!doctype html><html><body>sign in</body></html>')
};

/** A request the hole made, held until the design lands it. */
type Request = { addr: string; answer: (res: Response) => void; done: boolean };

/** A wait for the page's try, held until the design tries or gives up. */
type Wait = { go: (go: boolean) => void; done: boolean };

let requests: Request[] = [];
let waits: Wait[] = [];
let told = 0;
let said: unknown[][] = [];
let uncaught: unknown[] = [];
let hole_now: { kind: string; attempts?: number } = { kind: 'idle' };
let answer_now = 'none';
let paint_now = 'idle';
let repaint_armed = false;
let repaint_addr: string | null = null;
let repaint_gate: PromiseWithResolvers<void> | null = null;
let hole_el: Element | null = null;
let setup: Scope = scope();

/** Lets a put-back repaint the rig held go on (or gives it up as superseded). */
function release_repaint(): void {
	repaint_armed = false;
	repaint_addr = null;
	repaint_gate?.resolve();
	repaint_gate = null;
}

/** The page's retries, as the design takes them: a hole that waits is let go at the design's
 *  step, and nothing else of the page's (its budget, its batch) is here. */
const PAGE: PageRetries = {
	tried: () => {},
	wait: (_hole, _together, _at_least, signal) =>
		new Promise<boolean>((go) => {
			const w: Wait = {
				go: (yes) => {
					w.done = true;
					go(yes);
				},
				done: false
			};
			if (signal.aborted) return w.go(false);
			signal.addEventListener('abort', () => !w.done && w.go(false), { once: true });
			waits.push(w);
		}),
	answered: () => {},
	failed: () => {},
	left: () => {}
};

/** The input a person gives: held while the rig walks, so the only press is the design's step. */
const REAL_INPUT = [
	'pointerover',
	'pointerenter',
	'pointermove',
	'pointerdown',
	'pointerup',
	'mouseover',
	'mousedown',
	'click',
	'focusin',
	'touchstart',
	'keydown'
] as const;

/** The rig's realm: it hears `holeFailed`, as an app's realm does, and holds a put-back repaint
 *  until the design takes its step. */
const REALMS: ClientRealm[] = [
	{
		name: 'formal-region-hole',
		client: {
			hooks: {
				answerParsed: ({ fragment }) => {
					if (!repaint_armed) return;
					const answer = fragment.querySelector('[data-answer]');
					if (answer?.getAttribute('data-answer') !== repaint_addr) return;
					repaint_armed = false;
					repaint_gate = Promise.withResolvers<void>();
					return repaint_gate.promise;
				},
				holeFailed: (e: HoleFailedEvent) => {
					if (e.el === hole_el) told++;
				}
			}
		}
	}
];

/** Serves the hole's requests through the rig's gate, hears the code's words and its moves, and
 *  boots the runtime. */
export async function rig_setup(): Promise<void> {
	setup = scope();
	await import('../../src/runtime/hydrate-core.ts');
	patch(setup, window, 'fetch', () => (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input instanceof Request ? input.url : input);
		const signal = init?.signal ?? undefined;
		return new Promise<Response>((resolve, reject) => {
			const r: Request = {
				addr: addr_of(url),
				answer: (res) => {
					if (r.done) return;
					r.done = true;
					resolve(res);
				},
				done: false
			};
			signal?.addEventListener('abort', () => {
				if (r.done) return;
				r.done = true;
				reject(new DOMException('The fetch was aborted', 'AbortError'));
			});
			requests.push(r);
		});
	});
	patch(
		setup,
		console,
		'error',
		() =>
			(...args: unknown[]) =>
				void said.push(args)
	);
	// @why in dev the runtime warns of every failed fetch of a hole, final or not; the rig counts what it tells (`holeFailed`) instead (test: test/browser/formal-region-hole.test.ts › the real hole takes every step of the design RegionHole at the rig’s sizes, compared with the design after each)
	patch(setup, console, 'warn', () => () => {});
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
	const held = (e: Event) => {
		if (e.isTrusted) e.stopImmediatePropagation();
	};
	// @why a real pointer resting where the hole appears wakes it with no step of the design: the window's capture runs before the runtime's document listener (test: test/browser/formal-region-hole-pointer.test.ts › the hole takes only the design's steps while the real pointer rests where its fallback appears)
	for (const type of REAL_INPUT) addEventListener(type, held, { capture: true });
	setup.defer(() => {
		for (const type of REAL_INPUT) removeEventListener(type, held, { capture: true });
	});
	setup.defer(
		observe((name, _from, to) => {
			if (to === undefined) return;
			if (name === 'hole') hole_now = to as typeof hole_now;
			else if (name === 'hole-answer') answer_now = (to as { kind: string }).kind;
			else if (name === 'region-paint') paint_now = (to as { kind: string }).kind;
		})
	);
	subscribe_realms(REALMS);
	bootDev(REALMS);
}

export function rig_teardown(): void {
	setup.close();
	document.body.replaceChildren();
	_reset();
	vi.restoreAllMocks();
}

/** What the hole shows: its fallback, or the answer of an address. */
function face(el: Element): string {
	const answer = el.querySelector('[data-answer]');
	if (answer !== null) return answer.getAttribute('data-answer')!;
	return el.querySelector('[data-fallback]') !== null ? 'fallback' : `other: ${el.innerHTML}`;
}

/** What the design says the code shows in `t`, with `face` and `told` carried along the walk. */
function wanted(t: State, shows: string, times_told: number) {
	const hole = t.hole as string;
	const out = fetches_of(t);
	return {
		in: t.dom === 'in',
		hole,
		tries: ['armed', 'fetching', 'retrying'].includes(hole) ? (t.tries as number) : null,
		answer: t.answer as string,
		face: shows,
		asked: out.filter((f) => f.state !== 'unborn').map((f) => f.addr),
		out: (t.current as number) === 0 ? [] : [out[(t.current as number) - 1]!.addr],
		waits: t.dom === 'in' && hole === 'retrying' && !(t.stuck as boolean) ? 1 : 0,
		told: times_told
	};
}

/** What the code shows. */
function seen(el: Element) {
	const hole = hole_now.kind;
	return {
		in: el.isConnected,
		hole,
		tries: ['armed', 'fetching', 'retrying'].includes(hole) ? (hole_now.attempts ?? null) : null,
		answer: answer_now,
		face: face(el),
		asked: requests.map((r) => r.addr),
		out: requests.filter((r) => !r.done).map((r) => r.addr),
		waits: waits.filter((w) => !w.done).length,
		told
	};
}

/** The design's `MaxTries` at the plan's sizes, never the code's: a failure at the last try is
 *  landed as a failure (a refusal reaches the same state), so the tries are held to the code. */
let max_tries = 0;

/** How fetch `f` lands, in the step from `s` to `t`: the outcome that leads there. */
function outcome_of(s: State, t: State, f: number): string {
	if (t.landed as boolean) return t.answer as string;
	if (f !== (s.current as number))
		return !(s.told as boolean) && (t.told as boolean) ? 'failed' : 'answered';
	const hole = t.hole as string;
	if (hole === 'fetching') return 'refused';
	if (hole === 'failed')
		return (t.told as boolean) && (s.tries as number) + 1 < max_tries ? 'refused' : 'failed';
	if (hole === 'idle' && fetches_of(s)[f - 1]!.beaten && s.answer === t.answer) return 'answered';
	return 'failed';
}

type Step =
	| { kind: 'connects' | 'leaves' | 'fires' | 'retries' | 'given_up' | 'repaints' }
	| { kind: 'remints'; to: string }
	| { kind: 'arrives'; how: string }
	| { kind: 'lands'; f: number; how: string };

/** The design's step from `s` to `t`. */
function step_of(s: State, t: State): Step {
	if (s.dom !== t.dom) return { kind: t.dom === 'in' ? 'connects' : 'leaves' };
	if (s.addr !== t.addr) return { kind: 'remints', to: t.addr as string };
	if ((t.arrived as number) > (s.arrived as number))
		return { kind: 'arrives', how: (t.stored as Record<string, string>)[t.addr as string]! };
	const before = fetches_of(s);
	const after = fetches_of(t);
	const f = before.findIndex((x, i) => x.state === 'out' && after[i]!.state === 'landed');
	if (f >= 0) return { kind: 'lands', f: f + 1, how: outcome_of(s, t, f + 1) };
	if (s.repaint && !t.repaint) return { kind: 'repaints' };
	if (s.hole === 'retrying') return { kind: t.hole === 'failed' ? 'given_up' : 'retries' };
	return { kind: 'fires' };
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** Waits until the code shows `want`, a task at a time, then a few tasks more; what differed, or
 *  null. */
async function shows(el: Element, want: ReturnType<typeof wanted>): Promise<string | null> {
	const expected = JSON.stringify(want);
	const t0 = performance.now();
	let got = JSON.stringify(seen(el));
	while (got !== expected && performance.now() - t0 < FAIL_AFTER_MS) {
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
	requests = [];
	waits = [];
	told = 0;
	said = [];
	uncaught = [];
	hole_now = { kind: 'idle' };
	answer_now = 'none';
	paint_now = 'idle';
	release_repaint();
	runtime_session.visit.retries = PAGE;
	const live = document.createElement('ogygia-region');
	live.setAttribute('live', '');
	document.body.replaceChildren(live);
	const tick_with = (markup: string) =>
		(live as unknown as { applyLive(desc: Record<string, unknown>): Promise<void> }).applyLive({
			id: `hole-live-${w}`,
			module: '',
			props: {},
			html: markup,
			url: `/__ogygia__?id=live${String(w).padStart(8, '0')}&props=live&exp=9999999999&sig=stub`
		});
	await tick_with('<i></i>');
	const box = document.createElement('div');
	box.innerHTML = hole_markup(S(0).addr as string);
	const el = box.firstElementChild!;
	hole_el = el;
	let shown = 'fallback';
	let times_told = 0;
	try {
		const d0 = await shows(el, wanted(S(0), shown, times_told));
		if (d0 !== null) return `walk ${w}, its start: ${d0}`;
		for (let i = 1; i < path.length; i++) {
			const s = S(i - 1);
			const t = S(i);
			const step = step_of(s, t);
			switch (step.kind) {
				case 'connects':
					if (t.repaint === true) {
						release_repaint();
						repaint_armed = true;
						repaint_addr = (s.shown as Shown).addr;
					}
					live.replaceChildren(el);
					break;
				case 'leaves':
					el.remove();
					break;
				case 'fires':
					el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
					break;
				case 'remints':
					void tick_with(hole_markup(step.to));
					break;
				case 'arrives':
					write({
						a: frameAddress(endpoint(t.addr as string)),
						v: stamp(),
						html: step.how === 'kept' ? KEEP_FALLBACK_HTML : answer_html(t.addr as string)
					});
					break;
				case 'lands': {
					const r = requests[step.f - 1];
					if (r === undefined) return `walk ${w}, step ${i}: no request ${step.f} went out`;
					r.answer(RESPONSES[step.how]!(r.addr));
					break;
				}
				case 'repaints': {
					release_repaint();
					const t0 = performance.now();
					while (paint_now !== 'idle' && performance.now() - t0 < FAIL_AFTER_MS) await tick();
					break;
				}
				case 'retries':
				case 'given_up': {
					const wait = waits.find((x) => !x.done);
					if (wait === undefined)
						return `walk ${w}, step ${i}: the hole does not wait for the page's try`;
					wait.go(step.kind === 'retries');
					break;
				}
			}
			if (s.repaint && !t.repaint && step.kind !== 'repaints') release_repaint();
			if ((t.landed as boolean) && t.answer === 'answered') shown = (t.shown as Shown).addr;
			if (!(s.told as boolean) && (t.told as boolean)) times_told++;
			const d = await shows(el, wanted(t, shown, times_told));
			if (d !== null) return `walk ${w}, step ${i} (${describe_step(step)}): ${d}`;
		}
		return null;
	} finally {
		release_repaint();
		el.remove();
		live.remove();
		for (const r of requests) r.answer(new Response(null, { status: 204 }));
		for (const x of waits) if (!x.done) x.go(false);
		await tick();
		await tick();
		hole_el = null;
	}
}

let walked = 0;

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	max_tries = Number(plan.sizes?.MaxTries);
	if (!(max_tries > 0)) throw new Error('formal rig: the plan names no MaxTries');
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
