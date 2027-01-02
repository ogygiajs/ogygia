import { inject, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { observe } from '@ogygia/machine';
import { from_b64 } from './b64.ts';
import { said_codes, said_lines } from './said-lines.ts';
import { subscribe_realms } from '../_hooks.ts';
import type {
	RegionFailedEvent,
	RegionHydratedEvent,
	RegionMountEvent,
	RegionUnmountEvent
} from '../../src/contract/runtime-hooks.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { region_now } from '../../src/runtime/rules.ts';
import { give_turn, hold_turns, turn_loading, turn_waiting } from '../../src/runtime/schedule.ts';
import { give_slot, hold_slots, slots_of } from '../../src/runtime/load-scheduler.ts';
import {
	rig_arrival,
	rig_clear,
	rig_gate,
	rig_on_call,
	type AppCode
} from './fixtures/rig-hooks.ts';
import { say_took, tick, told_here as told_of, type Plan, type State } from './formal-rig-plans.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		formal_rig_requested: (name: string) => Promise<boolean>;
		formal_rig_forget: (names: string[]) => Promise<void>;
	}
}

export const NAME = 'RegionWake';
/** Each lifetime's island entry, by its gate's name: a module of its own, served as written
 *  (vitest.config.ts `formal_rig_entries`). */
const ENTRIES = '/@formal-rig/';
const entry_of = (gate: string): string => `${ENTRIES}${gate}.js`;
/** How long a step may take to settle as the design does (a step that settles waits only until it
 *  does). It times the runtime's own work, never a load of island code on its way ({@link settle}):
 *  the design does not model a download, which a busy runner's dev server can take seconds over. */
export const SETTLE_MS = 5000;
/** How long an entry the runtime asked for may take to arrive (it and every module it imports
 *  downloaded): a busy runner's dev server can take seconds over a module it transforms the first
 *  time. Past it, the download, or the runtime's import, is lost. */
const ARRIVE_MS = 120_000;
/** Each gate whose entry the rig watches, and whether it arrived (`rig_arrival`: its download is
 *  over). */
const ARRIVALS = new Map<string, boolean>();

/** Whether the entry `gate` arrived, watched from the first time this asks. */
function arrived_yet(gate: string): boolean {
	if (!ARRIVALS.has(gate)) {
		ARRIVALS.set(gate, false);
		void rig_arrival(gate).promise.then(() => {
			if (ARRIVALS.get(gate) === false) ARRIVALS.set(gate, true);
		});
	}
	return ARRIVALS.get(gate)!;
}
/** The planted bugs this run's part tells. */
export const told_here = (): Promise<string[]> => told_of(NAME);
export type { Plan };
/** This page's own prefix to its walks' entries, so two rig files in one run never share one. */
const PAGE = crypto.randomUUID().slice(0, 8);
const QUIET_TICKS = 8;
/** A failed wake's codes, and a failed re-render's: each said once, with its entry. */
const SAID = ['island_hydrate_failed', 'island_load_failed'];
const RERENDER = ['region_rerender_failed'];
export { tick };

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
const SAYS = [...SAID, ...RERENDER, 'interaction_hydrate_failed'];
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
		const coded = said_codes(args).some((code) => SAYS.includes(code));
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

/** How many times each link was said with one of the `SAID` or `RERENDER` codes (each names its
 *  entry). */
const said_links = new Map<string, number>();

function hears(args: unknown[]): void {
	errors.push(args);
	if (said_codes(args).some((code) => [...SAID, ...RERENDER].includes(code)))
		for (const line of said_lines(args)) said_links.set(line, (said_links.get(line) ?? 0) + 1);
}

/** How many times the failure of `entry`'s code was said with one of `codes` and its entry. */
function said_for(entry: string, codes: readonly string[]): number {
	const query = new URLSearchParams({ entry }).toString();
	return codes.reduce(
		(n, code) => n + (said_links.get(`https://ogygiajs.dev/e/${code}?${query}`) ?? 0),
		0
	);
}

/** The regions of the walk going on, by element: the `regionFailed` hook counts each lifetime's. */
const walking = new Map<Element, Region>();

/** Counts, by the lifetime the region of `el` is in, what `heard` picks of the walk's region. */
const count =
	(heard: (region: Region) => number[]) =>
	(e: { el: Element }): void => {
		const region = walking.get(e.el);
		if (region !== undefined) heard(region)[region.visit - 1]!++;
	};

/** The rig's realm: it hears `regionMount`, `regionFailed`, `regionHydrated` and `regionUnmount`,
 *  as an app's realm does. */
const REALMS = [
	{
		name: 'formal-rig',
		client: {
			hooks: {
				regionMount: count((region) => region.mounted) as (e: RegionMountEvent) => void,
				regionFailed: count((region) => region.told) as (e: RegionFailedEvent) => void,
				regionHydrated: count((region) => region.hydrated) as (e: RegionHydratedEvent) => void,
				regionUnmount: count((region) => region.unmounted) as (e: RegionUnmountEvent) => void
			}
		}
	}
];

/** What the rig compares for one region: the design's variables the code shows. `loading` (the
 *  island's code holds the islands below the fold) only once the code has settled: the code marks
 *  it after its load slot, a few awaits into its wake. `unmounts`: the islands let go per lifetime
 *  (the design's `app` true to false, or a throw its boundary took), counted by the probe's own
 *  teardown. `said`: how many times each lifetime's failure was said as a failed wake's, and
 *  `rerendered` as a failed re-render's (the design's once or never, by which). `told`: how many
 *  times the `regionFailed` hook was told of each lifetime (once each time its wake fails).
 *  `hydrated` and `woke`: how many times `regionHydrated` was told, and `ogygia:hydrated` sent, of
 *  each lifetime (once as its wake goes awake); `marked`: the region carries `data-hydrated` (from
 *  the first lifetime that woke on). `mounted` and `unmounted`: how many times `regionMount` and
 *  `regionUnmount` were told of each lifetime (a mount as its wake starts; its unmount once, as its
 *  wake ends with no live island or its teardown ends it); `hooked`: the region's mounts told less
 *  its unmounts told, over every lifetime, the design's own `hooked`. `markup`: what the region
 *  holds, the design's `markup` ({@link markup_of}); a region not yet on the page holds nothing
 *  (`gone`). `slots` and `places`, once the code has settled: how many of each lifetime's slots
 *  wait in the downloads line (its wake's, or one its ended lifetime left there), and how many
 *  places of the line it holds (from its slot's start until it gives it back). */
type Seen = {
	dom: string;
	life: string;
	wake: string;
	app: boolean;
	queued: boolean;
	loading?: boolean;
	slots?: number[];
	places?: number[];
	visit: number;
	ends: number[];
	mounts: number[];
	unmounts: number[];
	said: number[];
	rerendered: number[];
	told: number[];
	hydrated: number[];
	woke: number[];
	marked: boolean;
	mounted: number[];
	unmounted: number[];
	hooked: number;
	markup: string;
};

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

type Call = { kind: string; r: string; v: number; n: number };

const SERVER = (() => {
	const parsed = document.createElement('template');
	parsed.innerHTML = from_b64(inject('rig_render_b64'));
	return parsed.innerHTML;
})();

/** What a region holds, as the design names it: `gone` (no element and no text); for a live island
 *  `island` (the probe alone, adopted or rendered afresh); otherwise `server` (the server render
 *  exactly, up to the anchor pairs a hydrate in flight wraps it in); anything else is `other`. */
function markup_of(el: Element, live: boolean): string {
	if (el.children.length === 0 && el.textContent === '') return 'gone';
	const probe = el.querySelectorAll('[data-rig]').length === 1 && el.textContent === 'rig';
	if (live) return probe ? 'island' : 'other';
	const html = el.innerHTML
		.replace(/^(<!--\[-->)+/, '<!--[-->')
		.replace(/(<!--\]-->)+$/, '<!--]-->');
	return html === SERVER ? 'server' : 'other';
}

class Region {
	readonly el = document.createElement('ogygia-region');
	visit = 0;
	readonly ends: number[];
	readonly mounts: number[];
	readonly unmounts: number[];
	readonly told: number[];
	readonly hydrated: number[];
	readonly woke: number[];
	readonly mounted: number[];
	readonly unmounted: number[];
	readonly walk: number;
	readonly name: string;
	/** Changes a value the live island reads, so it renders again (its component's code gives it). */
	rerender: (() => void) | null = null;

	constructor(walk: number, name: string, visits: number) {
		this.walk = walk;
		this.name = name;
		const zeros = () => Array.from({ length: visits }, () => 0);
		this.ends = zeros();
		this.mounts = zeros();
		this.unmounts = zeros();
		this.told = zeros();
		this.hydrated = zeros();
		this.woke = zeros();
		this.mounted = zeros();
		this.unmounted = zeros();
		this.el.setAttribute('wake', 'interaction');
		this.el.addEventListener('ogygia:hydrated', () => {
			this.woke[this.visit - 1]!++;
		});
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
		const entries = this.ends.map((_, v) => entry_of(this.gate(v + 1)));
		return {
			dom: this.el.isConnected ? 'in' : 'out',
			life: now?.life ?? 'detached',
			wake: now?.wake ?? 'cold',
			app: now?.live ?? false,
			queued: turn_waiting(this.el),
			...(settled
				? {
						loading: turn_loading(this.el),
						slots: entries.map((entry) => slots_of(entry).waiting),
						places: entries.map((entry) => slots_of(entry).out)
					}
				: {}),
			visit: this.visit,
			ends: [...this.ends],
			mounts: [...this.mounts],
			unmounts: [...this.unmounts],
			said: entries.map((entry) => said_for(entry, SAID)),
			rerendered: entries.map((entry) => said_for(entry, RERENDER)),
			told: [...this.told],
			hydrated: [...this.hydrated],
			woke: [...this.woke],
			marked: this.el.hasAttribute('data-hydrated'),
			mounted: [...this.mounted],
			unmounted: [...this.unmounted],
			hooked: sum(this.mounted) - sum(this.unmounted),
			markup: markup_of(this.el, now?.live ?? false)
		};
	}

	/** Where what the code told breaks the pairing rule (every `regionMount` gets exactly one
	 *  `regionUnmount`), or null: per lifetime, one mount still owed while its wake is `waking` or
	 *  `awake`, none otherwise. */
	unpaired(): string | null {
		const wake = region_now(this.el)?.wake ?? 'cold';
		const open = wake === 'waking' || wake === 'awake';
		for (let v = 0; v < this.mounted.length; v++) {
			const owed = open && v === this.visit - 1 ? 1 : 0;
			if (this.mounted[v]! - this.unmounted[v]! !== owed)
				return `lifetime ${v + 1} was told regionMount ${this.mounted[v]} times and regionUnmount ${this.unmounted[v]} times, its wake ${wake}`;
		}
		return null;
	}

	connects(): void {
		if ((region_now(this.el)?.life ?? 'detached') === 'detached') {
			this.el.setAttribute('entry', entry_of(this.gate(this.visit + 1)));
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
/** The lifetimes of `r` whose island code is on its way in the design's state `st`: its run's, as
 *  it asks for that code or waits for it (`asking`, `loading`), and each lifetime that ended with
 *  its load out (`late`: its slot handed back, its code still to land). */
const on_its_way = (st: State, r: string): number[] => [
	...(field(st, 'late', r) as number[]),
	...(['asking', 'loading'].includes(field(st, 'run', r) as string)
		? [field(st, 'run_of', r) as number]
		: [])
];

/** What the design's steps along `path` mean for each region, after each state, as the rig
 *  compares it (the hooks by the plugin docs' table, internal/notes/FORMAL.md):
 *
 *  - `unmounts`: the islands each lifetime let go. A step where the design's `app` goes from true
 *    to false lets go the one its lifetime (`app_of`) mounted; a component that returned off the
 *    page is let go at once (its run's lifetime, `run_of`); a throw of its effects or of a later
 *    render lets it go at once too (its boundary takes the island's markup away), and the step
 *    that takes the island down after it lets nothing more go.
 *  - `told`: the `regionFailed` hook, told once each time a lifetime's wake goes to `failed`.
 *  - `hydrated`: `regionHydrated` (and `ogygia:hydrated`), told once as a lifetime's wake goes
 *    from `waking` to `awake`; `marked`: `data-hydrated`, from the first such step on.
 *  - `mounted`: `regionMount`, told as a lifetime's wake goes to `waking`.
 *  - `unmounted`: `regionUnmount`, told once for each `regionMount`, as the wake it started is
 *    over: it goes from `waking` or `awake` to anything but `awake` (it failed, a
 *    later render took its island down, or a teardown ended the lifetime). */
type Along = {
	unmounts: number[];
	told: number[];
	hydrated: number[];
	marked: boolean;
	mounted: number[];
	unmounted: number[];
};
function along(plan: Plan, path: number[], names: string[], visits: number) {
	const zeros = () => Array.from({ length: visits }, () => 0);
	const now = Object.fromEntries(
		names.map((r) => [
			r,
			{
				unmounts: zeros(),
				told: zeros(),
				hydrated: zeros(),
				marked: false,
				mounted: zeros(),
				unmounted: zeros()
			}
		])
	) as Record<string, Along>;
	const gone = new Set<string>();
	return path.map((s, i) => {
		if (i > 0) {
			const a = plan.states[path[i - 1]!]!;
			const b = plan.states[s]!;
			const call = call_of(a);
			for (const r of names) {
				const at = now[r]!;
				const app_of = (field(a, 'app_of', r) as number) - 1;
				const threw =
					call.r === r &&
					call_of(b).kind === 'none' &&
					((call.kind === 'effects' && (field(b, 'broke', r) as boolean[])[call.v - 1] === true) ||
						(call.kind === 'render' && field(b, 'rr', r) === 'caught'));
				if (threw && field(a, 'app', r) === true) {
					at.unmounts[app_of]!++;
					gone.add(r);
				}
				if (field(a, 'app', r) === false && field(b, 'app', r) === true) gone.delete(r);
				if (field(a, 'app', r) === true && field(b, 'app', r) === false) {
					if (gone.has(r)) gone.delete(r);
					else at.unmounts[app_of]!++;
				}
				if (
					call.kind === 'mount' &&
					call.r === r &&
					call_of(b).kind === 'none' &&
					field(b, 'run', r) === 'returned' &&
					field(b, 'app', r) === false
				)
					at.unmounts[(field(a, 'run_of', r) as number) - 1]!++;
				if (field(a, 'wake', r) !== 'failed' && field(b, 'wake', r) === 'failed')
					at.told[(field(b, 'visit', r) as number) - 1]!++;
				if (field(a, 'wake', r) === 'waking' && field(b, 'wake', r) === 'awake') {
					at.hydrated[(field(b, 'visit', r) as number) - 1]!++;
					at.marked = true;
				}
				const started = (st: State) => ['waking', 'awake'].includes(field(st, 'wake', r) as string);
				if (field(a, 'wake', r) !== 'waking' && field(b, 'wake', r) === 'waking')
					at.mounted[(field(b, 'visit', r) as number) - 1]!++;
				if (started(a) && field(b, 'wake', r) !== 'awake' && field(b, 'wake', r) !== 'waking')
					at.unmounted[(field(a, 'visit', r) as number) - 1]!++;
			}
		}
		return Object.fromEntries(
			names.map((r) => {
				const at = now[r]!;
				return [
					r,
					{
						unmounts: [...at.unmounts],
						told: [...at.told],
						hydrated: [...at.hydrated],
						marked: at.marked,
						mounted: [...at.mounted],
						unmounted: [...at.unmounted]
					}
				];
			})
		);
	});
}

/** The design's state of `r`, as the rig compares it. */
function wanted(s: State, at: Along, r: string, settled: boolean): Seen {
	const run = field(s, 'run', r) as string;
	const run_of = field(s, 'run_of', r) as number;
	const late_slot = field(s, 'late_slot', r) as number[];
	const places = field(s, 'places', r) as number[];
	const said = field(s, 'said', r) as string[];
	return {
		dom: field(s, 'dom', r) as string,
		life: field(s, 'life', r) as string,
		wake: field(s, 'wake', r) as string,
		app: field(s, 'app', r) as boolean,
		queued: run === 'queued',
		...(settled
			? {
					loading: ['loading', 'landed', 'broke', 'queued'].includes(run),
					slots: said.map(
						(_, v) =>
							(run === 'slot' && run_of === v + 1 ? 1 : 0) + (late_slot.includes(v + 1) ? 1 : 0)
					),
					places: said.map((_, v) => (places.includes(v + 1) ? 1 : 0))
				}
			: {}),
		visit: field(s, 'visit', r) as number,
		ends: field(s, 'ends', r) as number[],
		mounts: field(s, 'mounts', r) as number[],
		unmounts: at.unmounts,
		said: said.map((by) => (by === 'wake' ? 1 : 0)),
		rerendered: said.map((by) => (by === 'render' ? 1 : 0)),
		told: at.told,
		hydrated: at.hydrated,
		woke: at.hydrated,
		marked: at.marked,
		mounted: at.mounted,
		unmounted: at.unmounted,
		hooked: field(s, 'hooked', r) as number,
		markup: (field(s, 'visit', r) as number) > 0 ? (field(s, 'markup', r) as string) : 'gone'
	};
}

/** Microtasks the runtime queued and has not run (the design's `Pending`). */
function pending(s: State): boolean {
	const any = (v: string, is: (x: unknown) => boolean) =>
		Object.values(s[v] as Record<string, unknown>).some(is);
	return (
		any('checks', (c) => (c as number) > 0) ||
		any('run', (r) =>
			['asking', 'landed', 'broke', 'returned', 'threw', 'fxthrew'].includes(r as string)
		) ||
		any('fx', (f) => f === true) ||
		any('owed_say', (o) => (o as unknown[]).length > 0) ||
		any('rr', (r) => r !== 'none')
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
	| { kind: 'slot'; r: string; v: number }
	| { kind: 'starts'; code: AppCode; r: string; v: number; n: number }
	| { kind: 'again' }
	| { kind: 'returns'; ok: boolean }
	| { kind: 'micro' };

function step_of(s: State, t: State, regions: Map<string, Region>): Step {
	const a = call_of(s);
	const b = call_of(t);
	if (a.kind === 'none' && b.kind === 'module') return { kind: 'lands', r: b.r, v: b.v };
	if (a.kind === 'none' && b.kind === 'mount') return { kind: 'turn', r: b.r, v: b.v };
	if (a.kind === 'none' && (b.kind === 'effects' || b.kind === 'render'))
		return { kind: 'starts', code: b.kind, r: b.r, v: b.v, n: b.n };
	if (a.kind === 'mount' && b.kind === 'mount' && b.n === a.n + 1) return { kind: 'again' };
	if (a.kind !== 'none' && b.kind === 'none') {
		const r = a.r;
		const broke = (st: State) => (field(st, 'broke', r) as boolean[])[a.v - 1] === true;
		const ok =
			a.kind === 'module' || a.kind === 'effects'
				? !broke(t) || broke(s)
				: a.kind === 'render'
					? field(t, 'rr', r) !== 'caught'
					: field(t, 'run', r) === 'returned';
		return { kind: 'returns', ok };
	}
	const names = [...regions.keys()];
	for (const r of names) {
		const left = (field(s, 'late_slot', r) as number[]).filter(
			(v) => !(field(t, 'late_slot', r) as number[]).includes(v)
		);
		if (left.length > 0 && a.kind === 'none' && b.kind === 'none')
			return { kind: 'slot', r, v: left[0]! };
		if (field(s, 'run', r) === 'slot' && field(t, 'run', r) === 'asking')
			return { kind: 'slot', r, v: field(s, 'run_of', r) as number };
	}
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
	const updated = names.find((r) => field(s, 'rr', r) === 'none' && field(t, 'rr', r) === 'queued');
	if (updated !== undefined)
		return {
			kind: 'app',
			run: () => {
				const rerender = regions.get(updated)!.rerender;
				if (rerender === null)
					throw new Error('formal rig: an island to render again gave no way to');
				rerender();
			}
		};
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
	const gates = [...regions.values()].flatMap((region) =>
		region.ends.map((_, v) => region.gate(v + 1))
	);
	walking.clear();
	for (const region of regions.values()) walking.set(region.el, region);
	const derived = along(plan, path, names, visits);
	const stop = observe((_name, from, to, machine) => {
		for (const region of regions.values()) region.moved(machine, from.kind, to?.kind ?? null);
	});
	const differs = (i: number, label: string, settled: boolean): string | null => {
		for (const [r, region] of regions) {
			const unpaired = region.unpaired();
			if (unpaired !== null) return `${label}: ${r} breaks the pairing rule: ${unpaired}`;
			const at = derived[i]![r]!;
			const got = region.seen(settled);
			const want = wanted(S(i), at, r, settled);
			if (JSON.stringify(got) !== JSON.stringify(want))
				return `${label}: ${r} is ${JSON.stringify(got)}, the design ${JSON.stringify(want)}`;
		}
		return null;
	};
	const label = (i: number) => `walk ${w}, step ${i} (${describe(S(i - 1), S(i))})`;
	/** Whether island code on its way in the design's state `st` has not arrived. Only a state the
	 *  code was found in: a planted bug's design can have a load on its way that the code rightly
	 *  never started, and waiting on that would hold the walk {@link ARRIVE_MS}. */
	const loading = (st: State) => () =>
		[...regions].some(([r, region]) => on_its_way(st, r).some((v) => !arrived_yet(region.gate(v))));
	const at = marks();
	const first_found: { d: string | null } = { d: null };
	const note = (d: string | null) => {
		first_found.d ??= d;
	};
	const found = () => first_found.d;
	const runs: Run[] = [];
	rig_on_call((code, rerender) => {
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
		if (code === 'mount') region.rerender = rerender ?? null;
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
		return code === 'mount'
			? () => {
					region.unmounts[run.of.v - 1]!++;
				}
			: undefined;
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
				const gate = regions.get(act.r)!.gate(act.v);
				if (!(await asked(gate, settle(loading(S(i - 1))))))
					return `${label(i)}: the runtime never asked for the island's code ${entry_of(gate)} in ${SETTLE_MS / 1000} s`;
				if (!(await arrived(gate)))
					return `${label(i)}: the island's code ${entry_of(gate)} was asked for but never arrived in ${ARRIVE_MS / 1000} s (lost in its download)`;
				rig_gate(gate).resolve();
			} else if (act.kind === 'turn') give_turn(regions.get(act.r)!.el);
			else if (act.kind === 'slot') give_slot(entry_of(regions.get(act.r)!.gate(act.v)));
			else throw new Error(`formal rig: ${label(i)} is no step the rig takes`);
			await tick();
			const out_of_time = settle(loading(S(i - 1)));
			for (;;) {
				const d = found() ?? stray(at) ?? differs(end, label(end), true);
				if ((d === null && runs.length === 0) || found() !== null || out_of_time()) {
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
		walking.clear();
		for (const gate of gates) ARRIVALS.delete(gate);
		rig_clear();
		errors.length = 0;
		warnings.length = 0;
		uncaught.length = 0;
		said_links.clear();
		await commands.formal_rig_forget(gates);
	}
}

/** A wait's clock, timed by the rig's own state: it is out of time once {@link SETTLE_MS} passed
 *  with no island code on its way (`loading`), counting only time it was quiet both before and
 *  after; or, island code on its way that never arrives, at {@link ARRIVE_MS}. */
function settle(loading: () => boolean): () => boolean {
	const start = performance.now();
	let last = start;
	let was = loading();
	let quiet = 0;
	return () => {
		const now = performance.now();
		const is = loading();
		if (!was && !is) quiet += now - last;
		last = now;
		was = is;
		return quiet > SETTLE_MS || now - start > ARRIVE_MS;
	};
}

/** Whether the page asked the rig's server for the entry `gate` before `out_of_time`. */
async function asked(gate: string, out_of_time: () => boolean): Promise<boolean> {
	while (!(await commands.formal_rig_requested(gate))) {
		if (out_of_time()) return false;
		await new Promise((r) => setTimeout(r, 20));
	}
	return true;
}

/** Whether the entry `gate` arrived within {@link ARRIVE_MS}. */
async function arrived(gate: string): Promise<boolean> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<false>((r) => (timer = setTimeout(() => r(false), ARRIVE_MS)));
	try {
		return await Promise.race([rig_arrival(gate).promise.then(() => true as const), late]);
	} finally {
		clearTimeout(timer);
	}
}

let walked = 0;

/** Walks every one of `plan`'s walks (each with its own gates); what differed, each with its walk.
 *  Says once how long its walks took (the first and the last hundred apart, so a run that slows as
 *  it goes shows). */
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
					.map((s, i) => `  ${i + 1}. ${describe(plan.states[path[i]!]!, plan.states[s]!)}`);
				out.push([d, 'the walk:', ...steps].join('\n'));
				if (stop_at_first) break;
			}
		}
	} finally {
		await say_took(took, step_counts);
	}
	return out;
}

/** Loads the runtime's hydrate code (a wake waits on it, and a dev server's first load of it can
 *  be slow), hears the console and the window, holds the drain's turns and the downloads line's
 *  slots, and boots the runtime. */
export async function rig_setup(): Promise<void> {
	await import('../../src/runtime/hydrate-core.ts');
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
	hold_slots((label) => label?.startsWith(ENTRIES) === true);
	subscribe_realms(REALMS);
	bootDev(REALMS);
}

export function rig_teardown(): void {
	hold_turns(false);
	hold_slots(null);
	vi.restoreAllMocks();
}
