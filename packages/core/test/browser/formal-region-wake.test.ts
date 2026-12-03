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
import { give_turn, hold_turns, turn_waiting } from '../../src/runtime/schedule.ts';
import { rig_gate, rig_on_mount } from './fixtures/rig-hooks.ts';

type State = Record<string, unknown>;
interface Plan {
	states: State[];
	init: number[];
	edges: Array<[number, number]>;
	walks: number[][];
	bugs: string[];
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

/** What the rig compares for one region: the design's variables the code shows. */
type Seen = {
	dom: string;
	life: string;
	wake: string;
	app: boolean;
	queued: boolean;
	visit: number;
	ends: number[];
	mounts: number[];
	said: boolean;
};

const errors: string[][] = [];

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

	get gate(): string {
		return `w${this.walk}-${this.name}-${this.visit}`;
	}

	moved(machine: object, from: string, to: string | null): void {
		const now = region_now(this.el);
		if (now === null) return;
		if (machine === now.runs[0] && from === 'detached' && to === 'connected') this.visit++;
		if (machine === now.runs[0] && to === 'detached') this.ends[this.visit - 1]!++;
		if (machine === now.runs[1] && to === 'awake') this.mounts[this.visit - 1]!++;
	}

	seen(): Seen {
		const now = region_now(this.el);
		const gate = this.gate;
		return {
			dom: this.el.isConnected ? 'in' : 'out',
			life: now?.life ?? 'detached',
			wake: now?.wake ?? 'cold',
			app: now?.live ?? false,
			queued: turn_waiting(this.el),
			visit: this.visit,
			ends: [...this.ends],
			mounts: [...this.mounts],
			said: this.visit > 0 && errors.some((e) => e.some((line) => line.includes(gate)))
		};
	}

	connects(): void {
		if ((region_now(this.el)?.life ?? 'detached') === 'detached') {
			this.el.setAttribute('entry', `${ENTRY}?w${this.walk}-${this.name}-${this.visit + 1}`);
			this.el.innerHTML = from_b64(inject('rig_render_b64'));
		}
		document.body.append(this.el);
	}

	fires(): void {
		const probe = this.el.querySelector('[data-rig]') ?? this.el;
		probe.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
	}
}

/** The design's state of `r`, as the rig compares it. */
function wanted(s: State, r: string): Seen {
	const at = (v: string) => (s[v] as Record<string, unknown>)[r];
	return {
		dom: at('dom') as string,
		life: at('life') as string,
		wake: at('wake') as string,
		app: at('app') as boolean,
		queued: at('run') === 'queued',
		visit: at('visit') as number,
		ends: at('ends') as number[],
		mounts: at('mounts') as number[],
		said: at('said') as boolean
	};
}

type Step =
	| { kind: 'app'; run: () => void }
	| { kind: 'task'; run: () => void }
	| { kind: 'turn'; region: string };
/** One walk along the design, the code driven beside it; what differed first, or null. */
async function walk(plan: Plan, path: number[], w: number): Promise<string | null> {
	document.body.replaceChildren();
	await tick();
	const first = plan.states[path[0]!]!;
	const names = Object.keys(first.dom as Record<string, unknown>);
	const visits = ((first.ends as Record<string, unknown[]>)[names[0]!] ?? []).length;
	const regions = new Map(names.map((n) => [n, new Region(w, n, visits)]));
	const stop = observe((_name, from, to, machine) => {
		for (const region of regions.values()) region.moved(machine, from.kind, to?.kind ?? null);
	});
	const differs = (s: State, label: string): string | null => {
		for (const [r, region] of regions) {
			const got = region.seen();
			const want = wanted(s, r);
			if (JSON.stringify(got) !== JSON.stringify(want))
				return `${label}: ${r} is ${JSON.stringify(got)}, the design ${JSON.stringify(want)}`;
		}
		return null;
	};
	const settles = async (s: State, label: string): Promise<string | null> => {
		const until = performance.now() + SETTLE_MS;
		for (;;) {
			const d = differs(s, label);
			if (d === null || performance.now() > until) return d;
			await tick();
		}
	};
	try {
		let i = 1;
		while (i < path.length) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			const label = `walk ${w}, step ${i} (${describe(s, t)})`;
			const step = step_of(s, t, regions);
			if (step.kind === 'app') {
				step.run();
				const d = t.due === true ? null : differs(t, label);
				if (d !== null) return d;
				i++;
				continue;
			}
			if (step.kind === 'task') {
				step.run();
				await tick();
				const d = t.due === true ? null : await settles(t, label);
				if (d !== null) return d;
				i++;
				continue;
			}
			const region = regions.get(step.region)!;
			let j = i + 1;
			const inner: Array<{ run: () => void; to: State; label: string }> = [];
			for (; j < path.length; j++) {
				const a = plan.states[path[j - 1]!]!;
				const b = plan.states[path[j]!]!;
				if (mounts_of(a, b) !== null) break;
				const inner_step = step_of(a, b, regions);
				if (inner_step.kind !== 'app')
					throw new Error(`formal rig: ${describe(a, b)} inside a mount is not the app's`);
				inner.push({
					run: inner_step.run,
					to: b,
					label: `walk ${w}, step ${j} (${describe(a, b)})`
				});
			}
			if (j >= path.length) throw new Error(`formal rig: walk ${w} ends inside a mount`);
			const done = plan.states[path[j]!]!;
			const ok = mounts_of(plan.states[path[j - 1]!]!, done)!.ok;
			let calls = 0;
			let inside: string | null = null;
			rig_on_mount(() => {
				calls++;
				if (calls === 1) {
					inside = differs(t, label);
					for (const step of inner) {
						if (inside !== null) break;
						step.run();
						inside = step.to.due === true ? null : differs(step.to, step.label);
					}
				}
				if (!ok) throw new Error(`the rig's island throws as it mounts (${region.gate})`);
			});
			give_turn(region.el);
			const until = performance.now() + SETTLE_MS;
			while (calls === 0 && performance.now() < until) await tick();
			const settled =
				done.due === true
					? null
					: await settles(
							done,
							`walk ${w}, step ${j} (${describe(plan.states[path[j - 1]!]!, done)})`
						);
			rig_on_mount(null);
			if (calls === 0) return `${label}: ${step.region}'s island never mounted`;
			if (inside !== null) return inside;
			if (settled !== null) return settled;
			i = j + 1;
		}
		return null;
	} finally {
		stop();
		rig_on_mount(null);
	}
}

/** Which region's turn ends from `s` to `t`, and whether its island's code returned. */
function mounts_of(s: State, t: State): { region: string; ok: boolean } | null {
	for (const r of Object.keys(s.run as Record<string, unknown>)) {
		const a = (s.run as Record<string, string>)[r];
		const b = (t.run as Record<string, string>)[r];
		if (a === 'mounting' && b === 'none') {
			const failed =
				(t.wake as Record<string, string>)[r] === 'failed' &&
				(s.wake as Record<string, string>)[r] !== 'failed';
			const said =
				(t.said as Record<string, boolean>)[r] && !(s.said as Record<string, boolean>)[r];
			return { region: r, ok: !(failed || said) && (t.stack as unknown) !== r };
		}
	}
	return null;
}

function step_of(s: State, t: State, regions: Map<string, Region>): Step {
	const field = (st: State, v: string, r: string) => (st[v] as Record<string, unknown>)[r];
	const names = [...regions.keys()];
	if (s.stack === 'none' && t.stack !== 'none') return { kind: 'turn', region: t.stack as string };
	const checks = (st: State) => names.reduce((n, r) => n + (field(st, 'checks', r) as number), 0);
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
	if (checks(t) < checks(s)) return { kind: 'task', run: () => {} };
	const loads = names.find(
		(r) => field(s, 'run', r) === 'loading' && field(t, 'run', r) !== 'loading'
	);
	if (loads !== undefined) {
		const ok = field(t, 'run', loads) === 'queued';
		return {
			kind: 'task',
			run: () => {
				const region = regions.get(loads)!;
				const gate = `w${region.walk}-${loads}-${field(s, 'run_of', loads) as number}`;
				rig_gate(gate).resolve(ok ? 'ok' : 'broken');
			}
		};
	}
	throw new Error(`formal rig: no step of the code for ${describe(s, t)}`);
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

async function walks(plan: Plan, from: number, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	for (const [n, path] of plan.walks.entries()) {
		const d = await walk(plan, path, from + n);
		if (d !== null) {
			out.push(d);
			if (stop_at_first) break;
		}
	}
	return out;
}

beforeAll(() => {
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
		errors.push(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))));
	});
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
	expect(rules()).toEqual([]);
}, 600_000);

test('each planted bug not in today, walked along, the code is told apart from', async () => {
	const { planted, today, unseen } = await commands.formal_rig_bugs(NAME);
	const missed: string[] = [];
	for (const bug of planted) {
		if (today.includes(bug) || unseen.includes(bug)) continue;
		const plan = await commands.formal_rig(NAME, bug);
		const differs = await walks(plan, walked, true);
		walked += plan.walks.length;
		if (differs.length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 600_000);
