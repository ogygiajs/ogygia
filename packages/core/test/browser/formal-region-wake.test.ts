// THE REGION WAKE RIG (internal/notes/FORMAL.md): the real runtime driven one step of the design
// RegionWake at a time, along every step of its state graph at the rig's sizes, the code's state
// compared with the design's after each one; the design's planted bugs `today` names are the ones
// the code shows, and every other planted bug, walked along, the code is told apart from.
import { afterAll, beforeAll, expect, inject, test, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { observe } from '@ogygia/machine';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { region_now } from '../../src/runtime/rules.ts';
import {
	give_turn,
	hold_turns,
	schedule_idle,
	turn_loading,
	turn_waiting
} from '../../src/runtime/schedule.ts';
import { rig_gate, rig_on_call, type AppCode } from './fixtures/rig-hooks.ts';

type State = Record<string, unknown>;
interface Plan {
	states: State[];
	init: number[];
	edges: Array<[number, number]>;
	walks: number[][];
	bugs: string[];
	clean?: Omit<Plan, 'bugs' | 'clean'>;
}

declare module 'vitest/browser' {
	interface BrowserCommands {
		formal_rig: (name: string, bug?: string) => Promise<Plan>;
		formal_rig_bugs: (
			name: string
		) => Promise<{ planted: string[]; today: string[]; unseen: string[] }>;
	}
}

const NAME = 'RegionWake';
const ENTRY = '/test/browser/fixtures/rig-entry.ts';
const SETTLE_MS = 1000;
const QUIET_TICKS = 8;
const SAID = ['island_hydrate_failed', 'island_load_failed'];
const channel = new MessageChannel();
const ticks: Array<() => void> = [];
channel.port1.onmessage = () => ticks.shift()?.();
const tick = () =>
	new Promise<void>((r) => {
		ticks.push(r);
		channel.port2.postMessage(null);
	});

type Broken = Array<{ code: string; detail: string }>;
const rules = (): Broken =>
	(globalThis as unknown as { __ogygia_rules: () => Broken }).__ogygia_rules();

/** Everything said on the console's error channel, as given. */
const errors: unknown[][] = [];
/** Every error nothing caught (the window's `error` and `unhandledrejection`). */
const uncaught: unknown[] = [];
/** The codes the console may carry: a wake's failure said, and the capture's replay of it. */
const SAYS = [...SAID, 'interaction_hydrate_failed'];

/** Something the console or the window carried since `errors_at` / `uncaught_at` that no step of
 *  the design says: an error nothing caught, or one said with another code. */
function stray(errors_at: number, uncaught_at: number): string | null {
	if (uncaught.length > uncaught_at)
		return `an error nothing caught: ${String(uncaught[uncaught_at])}`;
	for (const args of errors.slice(errors_at)) {
		const coded = args.some(
			(a) =>
				a instanceof Error &&
				a.name === 'OgygiaError' &&
				SAYS.includes((a as Error & { code: string }).code)
		);
		if (!coded) return `the console said what no step says: ${args.map(String).join(' ')}`;
	}
	return null;
}

/** The links of every failure said with one of the `SAID` codes (each names its entry). */
const said_links = new Set<string>();

function hears(args: unknown[]): void {
	errors.push(args);
	for (const a of args)
		if (
			a instanceof Error &&
			a.name === 'OgygiaError' &&
			SAID.includes((a as Error & { code: string }).code)
		)
			for (const line of a.message.split('\n')) said_links.add(line);
}

/** Was the failure of `entry`'s code said, with its message code and its entry? */
function said_for(entry: string): boolean {
	const query = new URLSearchParams({ entry }).toString();
	return SAID.some((code) => said_links.has(`https://ogygiajs.dev/e/${code}?${query}`));
}

/** What the rig compares for one region: the design's variables the code shows. `loading` (the
 *  island's code holds the islands below the fold) only once the code has settled: the code marks
 *  it after its load slot, a few awaits into its wake. */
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
	said: boolean[];
};

type Call = { kind: string; r: string; v: number; n: number };

class Region {
	readonly el = document.createElement('ogygia-region');
	visit = 0;
	readonly ends: number[];
	readonly mounts: number[];
	readonly walk: number;
	readonly name: string;

	constructor(walk: number, name: string, visits: number) {
		this.walk = walk;
		this.name = name;
		this.ends = Array.from({ length: visits }, () => 0);
		this.mounts = Array.from({ length: visits }, () => 0);
		this.el.setAttribute('wake', 'interaction');
	}

	gate(v: number): string {
		return `w${this.walk}-${this.name}-${v}`;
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

/** The design's state of `r`, as the rig compares it. */
function wanted(s: State, r: string, settled: boolean): Seen {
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
		said: field(s, 'said', r) as boolean[]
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

/** One run of the app's code the design takes, and what the rig does inside it. */
type Run = {
	kind: AppCode;
	/** A run of effects: its island's region and lifetime, whose mounts it counts. */
	of: { r: string; v: number } | null;
	label: string;
	at: State;
	inner: Array<{ run: () => void; to: State; label: string }>;
	throws: boolean;
	/** The state once the code that called it is done, before any microtask but the effects Svelte
	 *  queued as hydrating began: checked in a microtask queued as it starts (first of its chain of
	 *  runs), so it runs after those effects and before anything the app's code queued. */
	due: { state: State; label: string } | null;
};

type Step =
	| { kind: 'app'; run: () => void }
	| { kind: 'lands'; r: string; v: number }
	| { kind: 'turn'; r: string }
	| { kind: 'starts'; code: AppCode; r: string; v: number; n: number }
	| { kind: 'again' }
	| { kind: 'returns'; ok: boolean }
	| { kind: 'micro' };

function step_of(s: State, t: State, regions: Map<string, Region>): Step {
	const a = call_of(s);
	const b = call_of(t);
	if (a.kind === 'none' && b.kind === 'module') return { kind: 'lands', r: b.r, v: b.v };
	if (a.kind === 'none' && b.kind === 'mount') return { kind: 'turn', r: b.r };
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
	const stop = observe((_name, from, to, machine) => {
		for (const region of regions.values()) region.moved(machine, from.kind, to?.kind ?? null);
	});
	const differs = (s: State, label: string, settled: boolean): string | null => {
		for (const [r, region] of regions) {
			const got = region.seen(settled);
			const want = wanted(s, r, settled);
			if (JSON.stringify(got) !== JSON.stringify(want))
				return `${label}: ${r} is ${JSON.stringify(got)}, the design ${JSON.stringify(want)}`;
		}
		return null;
	};
	const label = (i: number) => `walk ${w}, step ${i} (${describe(S(i - 1), S(i))})`;
	const errors_at = errors.length;
	const uncaught_at = uncaught.length;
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
			return;
		}
		if (run.kind !== code) {
			note(`${run.label}: the code ran app code (${code}) where the design runs ${run.kind}`);
			return;
		}
		if (run.of !== null) regions.get(run.of.r)!.mounts[run.of.v - 1]!++;
		const due = run.due;
		if (due !== null)
			queueMicrotask(() => note(differs(due.state, `${due.label}, as it returns`, false)));
		note(differs(run.at, run.label, false));
		for (const step of run.inner) {
			if (found() !== null) break;
			step.run();
			note(differs(step.to, step.label, false));
		}
		if (run.throws) throw new Error(`the rig's ${code} code throws (${run.label})`);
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
				const begins = (kind: AppCode, of: Run['of'] = null) => {
					const run: Run = {
						kind,
						of,
						label: label(j),
						at: S(j),
						inner: [],
						throws: false,
						due: null
					};
					segment.open = run;
					segment.chain ??= run;
					runs.push(run);
				};
				if (step.kind === 'lands') begins('module');
				else if (step.kind === 'turn') begins('mount');
				else if (step.kind === 'starts') begins(step.code, { r: step.r, v: step.v });
				else if (step.kind === 'again') {
					segment.open!.throws = true;
					begins('mount');
				} else if (step.kind === 'returns') {
					segment.open!.throws = !step.ok;
					const due = { state: S(j), label: label(j) };
					if (segment.open!.kind === 'effects' && segment.mounted !== null)
						segment.mounted.due = due;
					else segment.chain!.due = due;
					segment.mounted = segment.chain!.kind === 'mount' ? segment.chain : null;
					segment.open = null;
					segment.chain = null;
				} else if (step.kind === 'app' && segment.open !== null)
					segment.open.inner.push({ run: step.run, to: S(j), label: label(j) });
				else if (step.kind === 'app' && j !== i)
					throw new Error(
						`formal rig: ${label(j)} is the app's, outside its code, where the code is busy`
					);
			}
			if (act.kind === 'app') {
				act.run();
				note(differs(S(i), label(i), false));
			} else if (act.kind === 'lands') {
				const region = regions.get(act.r)!;
				rig_gate(region.gate(act.v)).resolve();
			} else if (act.kind === 'turn') give_turn(regions.get(act.r)!.el);
			else throw new Error(`formal rig: ${label(i)} is no step the rig takes`);
			await tick();
			const until = performance.now() + SETTLE_MS;
			for (;;) {
				const d = found() ?? stray(errors_at, uncaught_at) ?? differs(S(end), label(end), true);
				if ((d === null && runs.length === 0) || found() !== null || performance.now() > until) {
					if (found() !== null) return found();
					if (runs.length > 0)
						return `${runs[0]!.label}: the code never ran the app's ${runs[0]!.kind} code`;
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
			stray(errors_at, uncaught_at) ??
			differs(S(path.length - 1), `walk ${w}, once quiet after its last step`, true)
		);
	} finally {
		stop();
		rig_on_call(null);
	}
}

async function walks(plan: Plan, from: number, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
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

beforeAll(() => {
	addEventListener('error', (e) => {
		uncaught.push(e.error ?? e.message);
		e.preventDefault();
	});
	addEventListener('unhandledrejection', (e) => {
		uncaught.push(e.reason);
		e.preventDefault();
	});
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => hears(args));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	hold_turns(true);
	bootDev();
});

afterAll(() => {
	hold_turns(false);
	vi.restoreAllMocks();
});

let walked = 0;

test('the code takes every step of the design, with the bugs today names planted', async () => {
	const plan = await commands.formal_rig(NAME);
	expect(plan.walks.length).toBeGreaterThan(0);
	const differs = await walks(plan, walked, true);
	walked += plan.walks.length;
	expect(differs).toEqual([]);
	document.body.replaceChildren();
	await tick();
	hold_turns(false);
	await tick();
	expect(schedule_idle(), 'the drain, let go, has no turn left to give').toBe(true);
	hold_turns(true);
	expect(rules()).toEqual([]);
}, 600_000);

test('each planted bug not in today, walked along, the code is told apart from', async () => {
	const { planted, today, unseen } = await commands.formal_rig_bugs(NAME);
	const missed: string[] = [];
	const differed: string[] = [];
	for (const bug of planted) {
		if (today.includes(bug) || unseen.includes(bug)) continue;
		const plan = await commands.formal_rig(NAME, bug);
		const clean = { ...plan.clean!, bugs: [] };
		differed.push(...(await walks(clean, walked, true)));
		walked += clean.walks.length;
		const differs = await walks(plan, walked, true);
		walked += plan.walks.length;
		if (differs.length === 0) missed.push(bug);
	}
	expect(differed, "the code, walked along the design at each bug's sizes").toEqual([]);
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 600_000);
