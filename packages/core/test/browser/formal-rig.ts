// THE REGION WAKE RIG (internal/notes/FORMAL.md): the real runtime driven one step of the design
// RegionWake at a time, the code's state compared with the design's after each one. The walks
// themselves; formal-region-wake.test.ts walks the design (every PR, every engine), and
// formal-region-wake-apart.test.ts tells the code apart from each planted bug (when the formal
// area or the rig changes, and nightly).
import { inject, vi } from 'vitest';
import { observe } from '@ogygia/machine';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { region_now } from '../../src/runtime/rules.ts';
import { give_turn, hold_turns, turn_loading, turn_waiting } from '../../src/runtime/schedule.ts';
import { rig_gate, rig_on_call, type AppCode } from './fixtures/rig-hooks.ts';

type State = Record<string, unknown>;
export interface Plan {
	states: State[];
	init: number[];
	edges: Array<[number, number]>;
	walks: number[][];
	bugs: string[];
}

declare module 'vitest/browser' {
	interface BrowserCommands {
		formal_rig: (name: string, bug?: string) => Promise<Plan>;
		formal_rig_clean: (name: string) => Promise<Plan[]>;
		formal_rig_bugs: (
			name: string
		) => Promise<{ planted: string[]; today: string[]; unseen: string[] }>;
	}
}

export const NAME = 'RegionWake';
const ENTRY = '/test/browser/fixtures/rig-entry.ts';
/** How long a step may take to settle as the design does: each walk's entry is a module the dev
 *  server serves for the first time, so a busy machine is given room (a step that settles waits
 *  only until it does). */
const SETTLE_MS = 5000;
/** This page's own prefix to its walks' entries, so two rig files in one run never share one. */
const PAGE = crypto.randomUUID().slice(0, 8);
const QUIET_TICKS = 8;
const SAID = ['island_hydrate_failed', 'island_load_failed'];
const channel = new MessageChannel();
const ticks: Array<() => void> = [];
channel.port1.onmessage = () => ticks.shift()?.();
export const tick = (): Promise<void> =>
	new Promise<void>((r) => {
		ticks.push(r);
		channel.port2.postMessage(null);
	});

type Broken = Array<{ code: string; detail: string }>;
export const rules = (): Broken =>
	(globalThis as unknown as { __ogygia_rules: () => Broken }).__ogygia_rules();

/** Everything said on the console's error channel, as given. */
const errors: unknown[][] = [];
/** Everything said on the console's warning channel, as given. */
const warnings: unknown[][] = [];
/** Every error nothing caught (the window's `error` and `unhandledrejection`). */
const uncaught: unknown[] = [];
/** The codes the console may carry: a wake's failure said, and the capture's replay of it. */
const SAYS = [...SAID, 'interaction_hydrate_failed'];
/** The warnings a step of the design gives, both of a component the design throws in: Svelte's, as
 *  it fails to hydrate, and the runtime's `hydration_discarded`, whose verdict names the strict
 *  attempt's throw, once a later attempt renders it afresh. */
const THROWN = "the rig's mount code throws";
const STRICT_THREW = 'Svelte threw on the strict attempt';

type Marks = { errors: number; warnings: number; uncaught: number };
const marks = (): Marks => ({
	errors: errors.length,
	warnings: warnings.length,
	uncaught: uncaught.length
});

/** Something the console or the window carried since `at` that no step of the design says: an
 *  error nothing caught, one said with another code, or a warning other than a thrown mount's (a
 *  component unmounted twice, say). */
function stray(at: Marks): string | null {
	if (uncaught.length > at.uncaught)
		return `an error nothing caught: ${String(uncaught[at.uncaught])}`;
	for (const args of errors.slice(at.errors)) {
		const coded = args.some(
			(a) =>
				a instanceof Error &&
				a.name === 'OgygiaError' &&
				SAYS.includes((a as Error & { code: string }).code)
		);
		if (!coded) return `the console said what no step says: ${args.map(String).join(' ')}`;
	}
	for (const args of warnings.slice(at.warnings)) {
		const thrown = args.some(
			(a) =>
				(a instanceof Error && a.message.startsWith(THROWN)) ||
				(typeof a === 'string' && a.includes(STRICT_THREW))
		);
		if (!thrown) return `the console warned what no step says: ${args.map(String).join(' ')}`;
	}
	return null;
}

/** How many times each link was said with one of the `SAID` codes (each names its entry). */
const said_links = new Map<string, number>();

function hears(args: unknown[]): void {
	errors.push(args);
	for (const a of args)
		if (
			a instanceof Error &&
			a.name === 'OgygiaError' &&
			SAID.includes((a as Error & { code: string }).code)
		)
			for (const line of a.message.split('\n'))
				said_links.set(line, (said_links.get(line) ?? 0) + 1);
}

/** How many times the failure of `entry`'s code was said, with its message code and its entry. */
function said_for(entry: string): number {
	const query = new URLSearchParams({ entry }).toString();
	return SAID.reduce(
		(n, code) => n + (said_links.get(`https://ogygiajs.dev/e/${code}?${query}`) ?? 0),
		0
	);
}

/** What the rig compares for one region: the design's variables the code shows. `loading` (the
 *  island's code holds the islands below the fold) only once the code has settled: the code marks
 *  it after its load slot, a few awaits into its wake. `unmounts`: the islands let go per lifetime
 *  (the design's `app` true to false), counted by the probe's own teardown. `said`: how many times
 *  each lifetime's failure was said (the design's once or never). */
type Seen = {
	dom: string;
	life: string;
	wake: string;
	app: boolean;
	queued: boolean;
	loading?: boolean;
	visit: number;
	ends: number[];
	mounts: number[];
	unmounts: number[];
	said: number[];
};

type Call = { kind: string; r: string; v: number; n: number };

class Region {
	readonly el = document.createElement('ogygia-region');
	visit = 0;
	readonly ends: number[];
	readonly mounts: number[];
	readonly unmounts: number[];
	readonly walk: number;
	readonly name: string;

	constructor(walk: number, name: string, visits: number) {
		this.walk = walk;
		this.name = name;
		this.ends = Array.from({ length: visits }, () => 0);
		this.mounts = Array.from({ length: visits }, () => 0);
		this.unmounts = Array.from({ length: visits }, () => 0);
		this.el.setAttribute('wake', 'interaction');
	}

	gate(v: number): string {
		return `${PAGE}-w${this.walk}-${this.name}-${v}`;
	}

	moved(machine: object, from: string, to: string | null): void {
		const now = region_now(this.el);
		if (now === null) return;
		if (machine === now.runs[0] && from === 'detached' && to === 'connected') this.visit++;
		if (machine === now.runs[0] && to === 'detached') this.ends[this.visit - 1]!++;
	}

	seen(settled: boolean): Seen {
		const now = region_now(this.el);
		return {
			dom: this.el.isConnected ? 'in' : 'out',
			life: now?.life ?? 'detached',
			wake: now?.wake ?? 'cold',
			app: now?.live ?? false,
			queued: turn_waiting(this.el),
			...(settled ? { loading: turn_loading(this.el) } : {}),
			visit: this.visit,
			ends: [...this.ends],
			mounts: [...this.mounts],
			unmounts: [...this.unmounts],
			said: this.ends.map((_, v) => said_for(`${ENTRY}?${this.gate(v + 1)}`))
		};
	}

	connects(): void {
		if ((region_now(this.el)?.life ?? 'detached') === 'detached') {
			this.el.setAttribute('entry', `${ENTRY}?${this.gate(this.visit + 1)}`);
			this.el.innerHTML = from_b64(inject('rig_render_b64'));
		}
		document.body.append(this.el);
	}

	fires(): void {
		const probe = this.el.querySelector('[data-rig]') ?? this.el;
		probe.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
	}
}

const field = (st: State, v: string, r: string) => (st[v] as Record<string, unknown>)[r];
const call_of = (st: State) => st.call as Call;

/** The islands each lifetime of each region let go, after each state of `path`: each step where
 *  the design's `app` goes from true to false lets go the one its lifetime (`app_of`) mounted, and
 *  a component that returned off the page is let go at once (its run's lifetime, `run_of`). */
function unmounts_along(plan: Plan, path: number[], names: string[], visits: number) {
	const now = Object.fromEntries(names.map((r) => [r, Array.from({ length: visits }, () => 0)]));
	return path.map((s, i) => {
		if (i > 0) {
			const a = plan.states[path[i - 1]!]!;
			const b = plan.states[s]!;
			for (const r of names) {
				if (field(a, 'app', r) === true && field(b, 'app', r) === false)
					now[r]![(field(a, 'app_of', r) as number) - 1]!++;
				const call = call_of(a);
				if (
					call.kind === 'mount' &&
					call.r === r &&
					call_of(b).kind === 'none' &&
					field(b, 'run', r) === 'returned' &&
					field(b, 'app', r) === false
				)
					now[r]![(field(a, 'run_of', r) as number) - 1]!++;
			}
		}
		return Object.fromEntries(names.map((r) => [r, [...now[r]!]]));
	});
}

/** The design's state of `r`, as the rig compares it. */
function wanted(s: State, unmounts: number[], r: string, settled: boolean): Seen {
	const run = field(s, 'run', r) as string;
	return {
		dom: field(s, 'dom', r) as string,
		life: field(s, 'life', r) as string,
		wake: field(s, 'wake', r) as string,
		app: field(s, 'app', r) as boolean,
		queued: run === 'queued',
		...(settled ? { loading: ['loading', 'landed', 'broke', 'queued'].includes(run) } : {}),
		visit: field(s, 'visit', r) as number,
		ends: field(s, 'ends', r) as number[],
		mounts: field(s, 'mounts', r) as number[],
		unmounts,
		said: (field(s, 'said', r) as boolean[]).map((said) => (said ? 1 : 0))
	};
}

/** Microtasks the runtime queued and has not run (the design's `Pending`). */
function pending(s: State): boolean {
	const any = (v: string, is: (x: unknown) => boolean) =>
		Object.values(s[v] as Record<string, unknown>).some(is);
	return (
		any('checks', (c) => (c as number) > 0) ||
		any('run', (r) => ['asking', 'landed', 'broke', 'returned', 'threw'].includes(r as string)) ||
		any('fx', (f) => f === true) ||
		any('owed_say', (o) => (o as unknown[]).length > 0)
	);
}

/** A state where the rig acts next: no app code running, no microtask queued. */
const quiet = (s: State) => call_of(s).kind === 'none' && !pending(s);

/** One run of the app's code the design takes, and what the rig does inside it. Steps are named
 *  by their index along the walk. */
type Run = {
	kind: AppCode;
	/** The run's region and lifetime: effects count its mounts, a component's code its unmounts. */
	of: { r: string; v: number };
	label: string;
	at: number;
	inner: Array<{ run: () => void; to: number; label: string }>;
	throws: boolean;
	/** The state once the code that called it is done, before any microtask but the effects Svelte
	 *  queued as hydrating began: checked in a microtask queued as it starts (first of its chain of
	 *  runs), so it runs after those effects and before anything the app's code queued. */
	due: { at: number; label: string } | null;
};

type Step =
	| { kind: 'app'; run: () => void }
	| { kind: 'lands'; r: string; v: number }
	| { kind: 'turn'; r: string; v: number }
	| { kind: 'starts'; code: AppCode; r: string; v: number; n: number }
	| { kind: 'again' }
	| { kind: 'returns'; ok: boolean }
	| { kind: 'micro' };

function step_of(s: State, t: State, regions: Map<string, Region>): Step {
	const a = call_of(s);
	const b = call_of(t);
	if (a.kind === 'none' && b.kind === 'module') return { kind: 'lands', r: b.r, v: b.v };
	if (a.kind === 'none' && b.kind === 'mount') return { kind: 'turn', r: b.r, v: b.v };
	if (a.kind === 'none' && b.kind === 'effects')
		return { kind: 'starts', code: 'effects', r: b.r, v: b.v, n: b.n };
	if (a.kind === 'mount' && b.kind === 'mount' && b.n === a.n + 1) return { kind: 'again' };
	if (a.kind !== 'none' && b.kind === 'none') {
		const r = a.r;
		const ok =
			a.kind === 'effects' ||
			(a.kind === 'module'
				? !(field(t, 'broke', r) as boolean[])[a.v - 1] ||
					(field(s, 'broke', r) as boolean[])[a.v - 1] === true
				: field(t, 'run', r) === 'returned');
		return { kind: 'returns', ok };
	}
	const names = [...regions.keys()];
	const moved = names.filter((r) => field(s, 'dom', r) !== field(t, 'dom', r));
	if (moved.length > 0)
		return {
			kind: 'app',
			run: () => {
				for (const r of moved) {
					const region = regions.get(r)!;
					if (field(t, 'dom', r) === 'in') region.connects();
					else region.el.remove();
				}
			}
		};
	const fired = names.find(
		(r) => field(s, 'wake', r) === 'armed' && field(t, 'wake', r) === 'waking'
	);
	if (fired !== undefined) return { kind: 'app', run: () => regions.get(fired)!.fires() };
	return { kind: 'micro' };
}

function describe(s: State, t: State): string {
	const out: string[] = [];
	for (const v of Object.keys(t)) {
		const a = JSON.stringify(s[v]);
		const b = JSON.stringify(t[v]);
		if (a !== b) out.push(`${v} ${a} -> ${b}`);
	}
	return out.join('; ');
}

/** One walk along the design, the code driven beside it; what differed first, or null. */
async function walk(plan: Plan, path: number[], w: number): Promise<string | null> {
	document.body.replaceChildren();
	await tick();
	const S = (i: number) => plan.states[path[i]!]!;
	const first = S(0);
	const names = Object.keys(first.dom as Record<string, unknown>);
	const visits = ((first.ends as Record<string, unknown[]>)[names[0]!] ?? []).length;
	const regions = new Map(names.map((n) => [n, new Region(w, n, visits)]));
	const unmounts = unmounts_along(plan, path, names, visits);
	const stop = observe((_name, from, to, machine) => {
		for (const region of regions.values()) region.moved(machine, from.kind, to?.kind ?? null);
	});
	const differs = (i: number, label: string, settled: boolean): string | null => {
		for (const [r, region] of regions) {
			const got = region.seen(settled);
			const want = wanted(S(i), unmounts[i]![r]!, r, settled);
			if (JSON.stringify(got) !== JSON.stringify(want))
				return `${label}: ${r} is ${JSON.stringify(got)}, the design ${JSON.stringify(want)}`;
		}
		return null;
	};
	const label = (i: number) => `walk ${w}, step ${i} (${describe(S(i - 1), S(i))})`;
	const at = marks();
	const first_found: { d: string | null } = { d: null };
	const note = (d: string | null) => {
		first_found.d ??= d;
	};
	const found = () => first_found.d;
	const runs: Run[] = [];
	rig_on_call((code) => {
		const run = runs.shift();
		if (run === undefined) {
			note(`walk ${w}: the code ran app code (${code}) where the design runs none`);
			return undefined;
		}
		if (run.kind !== code) {
			note(`${run.label}: the code ran app code (${code}) where the design runs ${run.kind}`);
			return undefined;
		}
		const region = regions.get(run.of.r)!;
		if (code === 'effects') region.mounts[run.of.v - 1]!++;
		const due = run.due;
		if (due !== null)
			queueMicrotask(() => note(differs(due.at, `${due.label}, as it returns`, false)));
		note(differs(run.at, run.label, false));
		for (const step of run.inner) {
			if (found() !== null) break;
			step.run();
			note(differs(step.to, step.label, false));
		}
		if (run.throws) throw new Error(`${THROWN} (${run.label})`);
		return code === 'mount' ? () => void region.unmounts[run.of.v - 1]!++ : undefined;
	});
	try {
		let i = 1;
		while (i < path.length) {
			if (!quiet(S(i - 1)))
				throw new Error(`formal rig: walk ${w} acts at step ${i} where the code is busy`);
			const act = step_of(S(i - 1), S(i), regions);
			let end = i;
			while (!quiet(S(end))) end++;
			if (end >= path.length) throw new Error(`formal rig: walk ${w} ends where the code is busy`);
			const segment = {
				open: null as Run | null,
				chain: null as Run | null,
				mounted: null as Run | null
			};
			for (let j = i; j <= end; j++) {
				const step = j === i ? act : step_of(S(j - 1), S(j), regions);
				const begins = (kind: AppCode, of: Run['of']) => {
					const run: Run = {
						kind,
						of,
						label: label(j),
						at: j,
						inner: [],
						throws: false,
						due: null
					};
					segment.open = run;
					segment.chain ??= run;
					runs.push(run);
				};
				if (step.kind === 'lands') begins('module', { r: step.r, v: step.v });
				else if (step.kind === 'turn') begins('mount', { r: step.r, v: step.v });
				else if (step.kind === 'starts') begins(step.code, { r: step.r, v: step.v });
				else if (step.kind === 'again') {
					segment.open!.throws = true;
					begins('mount', segment.open!.of);
				} else if (step.kind === 'returns') {
					segment.open!.throws = !step.ok;
					const due = { at: j, label: label(j) };
					if (segment.open!.kind === 'effects' && segment.mounted !== null)
						segment.mounted.due = due;
					else segment.chain!.due = due;
					segment.mounted = segment.chain!.kind === 'mount' ? segment.chain : null;
					segment.open = null;
					segment.chain = null;
				} else if (step.kind === 'app' && segment.open !== null)
					segment.open.inner.push({ run: step.run, to: j, label: label(j) });
				else if (step.kind === 'app' && j !== i)
					throw new Error(
						`formal rig: ${label(j)} is the app's, outside its code, where the code is busy`
					);
			}
			if (act.kind === 'app') {
				act.run();
				note(differs(i, label(i), false));
			} else if (act.kind === 'lands') {
				const region = regions.get(act.r)!;
				rig_gate(region.gate(act.v)).resolve();
			} else if (act.kind === 'turn') give_turn(regions.get(act.r)!.el);
			else throw new Error(`formal rig: ${label(i)} is no step the rig takes`);
			await tick();
			const until = performance.now() + SETTLE_MS;
			for (;;) {
				const d = found() ?? stray(at) ?? differs(end, label(end), true);
				if ((d === null && runs.length === 0) || found() !== null || performance.now() > until) {
					if (found() !== null) return found();
					if (runs.length > 0)
						return `${runs[0]!.label}: the code never ran the app's ${runs[0]!.kind} code (said meanwhile: ${errors
							.slice(at.errors)
							.map((args) => args.map(String).join(' '))
							.join('; ')})`;
					if (d !== null) return d;
					break;
				}
				await tick();
			}
			i = end + 1;
		}
		for (let q = 0; q < QUIET_TICKS; q++) await tick();
		await new Promise((r) => setTimeout(r, 0));
		return (
			found() ??
			stray(at) ??
			differs(path.length - 1, `walk ${w}, once quiet after its last step`, true)
		);
	} finally {
		stop();
		rig_on_call(null);
	}
}

let walked = 0;

/** Walks every one of `plan`'s walks (each with its own gates); what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const from = walked;
	walked += plan.walks.length;
	for (const [n, path] of plan.walks.entries()) {
		const d = await walk(plan, path, from + n);
		if (d !== null) {
			const steps = path
				.slice(1)
				.map((s, i) => `  ${i + 1}. ${describe(plan.states[path[i]!]!, plan.states[s]!)}`);
			out.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	}
	return out;
}

/** Hears the console and the window, holds the drain's turns, and boots the runtime. */
export function rig_setup(): void {
	addEventListener('error', (e) => {
		uncaught.push(e.error ?? e.message);
		e.preventDefault();
	});
	addEventListener('unhandledrejection', (e) => {
		uncaught.push(e.reason);
		e.preventDefault();
	});
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => hears(args));
	vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warnings.push(args));
	hold_turns(true);
	bootDev();
}

export function rig_teardown(): void {
	hold_turns(false);
	vi.restoreAllMocks();
}
