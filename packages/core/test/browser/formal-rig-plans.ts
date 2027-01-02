/**
 * What every browser rig shares (internal/notes/FORMAL.md, "Rigs: the code walked along a design"):
 * the plans the run draws (`formal_rig`, `formal_rig_clean`, vitest.config.ts), the part of the
 * long walks this run takes, a task's tick, and the line each file says of how long its walks took.
 * What a rig drives and compares is its own (formal-rig.ts walks RegionWake, formal-navigation-rig.ts
 * the router's Navigation).
 */
import { inject } from 'vitest';
import { commands } from 'vitest/browser';

declare module 'vitest' {
	interface ProvidedContext {
		formal_rig_shard: string;
	}
}

/** A state of a design, as the checker prints it. */
export type State = Record<string, unknown>;

/** A rig's plan (internal/formal/src/rigs.ts): the states, its steps, and the walks over them. */
export interface Plan {
	states: State[];
	init: number[];
	edges: Array<[number, number]>;
	walks: number[][];
	bugs: string[];
	sizes?: Record<string, string>;
}

declare module 'vitest/browser' {
	interface BrowserCommands {
		formal_rig: (name: string, bug?: string) => Promise<Plan>;
		formal_rig_clean: (name: string, bugs: string[]) => Promise<Plan[]>;
		formal_rig_bugs: (
			name: string
		) => Promise<{ planted: string[]; today: string[]; unseen: string[] }>;
		formal_rig_say: (line: string) => Promise<void>;
	}
}

/** This run's part of the long walks, `<i>/<n>` (e2e.yml `formal-rig` runs them in parts). */
const [SHARD, SHARDS] = inject('formal_rig_shard').split('/').map(Number) as [number, number];

/** Whether this run is the last part of the long walks: the walks that are the same in every part
 *  (a design's own, at its sizes) run in it alone. The last, as the first also takes the server
 *  rigs of e2e.yml's `formal-rig` and is the longest. */
export const LAST_SHARD = SHARD === SHARDS;

/** The planted bugs of `name` this run's part tells (neither in `today` nor ones the rig cannot
 *  tell): every `SHARDS`th, so a part's two long files draw the same bugs' graphs, once. */
export async function told_here(name: string): Promise<string[]> {
	const { planted, today, unseen } = await commands.formal_rig_bugs(name);
	return planted
		.filter((bug) => !today.includes(bug) && !unseen.includes(bug))
		.filter((_, i) => i % SHARDS === SHARD - 1);
}

const channel = new MessageChannel();
const ticks: Array<() => void> = [];
channel.port1.onmessage = () => ticks.shift()?.();
/** One task of the browser's (a message, never a timer). */
export const tick = (): Promise<void> =>
	new Promise<void>((r) => {
		ticks.push(r);
		channel.port2.postMessage(null);
	});

/** One line on the run's output: how long `took`'s walks took, and how long each of their `steps`
 *  took (the first and the last hundred apart, so a run that slows as it goes shows). */
export async function say_took(took: number[], steps: number[]): Promise<void> {
	if (took.length === 0) return;
	const mean = (xs: number[]) => (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1);
	const total = took.reduce((a, b) => a + b, 0);
	const per_step = took.map((ms, i) => ms / Math.max(1, steps[i] ?? 1));
	await commands.formal_rig_say(
		`formal rig: ${took.length} walks in ${(total / 1000).toFixed(1)} s: ${mean(took)} ms a walk, the slowest ${Math.max(...took).toFixed(0)} ms; the first hundred ${mean(took.slice(0, 100))} ms, the last ${mean(took.slice(-100))} ms; ${mean(per_step)} ms/step, the first hundred ${mean(per_step.slice(0, 100))} ms/step, the last ${mean(per_step.slice(-100))} ms/step`
	);
}
