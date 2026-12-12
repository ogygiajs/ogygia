/**
 * What the machine rigs share (internal/notes/FORMAL.md, "Rigs"): the plans, drawn from the formal
 * area; timers the rig fires itself, so no walk waits on the clock and each timer fires on the
 * design's step; the console, so every message the code says is read; a settle that lets the code's
 * microtasks run out; and the loop that walks a plan.
 */
export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

/** One state of a design: each variable by name. */
export type State = Readonly<Record<string, unknown>>;
export type Plan = { states: State[]; walks: number[][] };

/** A timer the code set: what it runs, its delay, when it is due on the rig's clock, and whether it
 *  ran or was cleared. */
export type Timer = { fn: () => void; ms: number; due: number; cleared: boolean };

/**
 * The realm's timers while a walk runs: each one the code sets is kept with its delay and the time
 * it is due (the rig's clock when it was set, plus the delay), never started, and runs only when
 * the rig fires it.
 */
export class Timers {
	readonly #set: Timer[] = [];
	readonly #now: () => number;
	#saved: Record<string, unknown> | null = null;

	/** `now` is the rig's clock, which the timers' due times are read on. */
	constructor(now: () => number = () => 0) {
		this.#now = now;
	}

	install(): void {
		const g = globalThis as unknown as Record<string, unknown>;
		this.#saved = {
			setTimeout: g.setTimeout,
			clearTimeout: g.clearTimeout,
			clearInterval: g.clearInterval
		};
		const clear = (t: unknown) => {
			if (t !== undefined && t !== null) (t as Timer).cleared = true;
		};
		g.setTimeout = (fn: () => void, ms?: number) => {
			const delay = Math.max(0, Number(ms ?? 0) || 0);
			const t: Timer = { fn, ms: delay, due: this.#now() + delay, cleared: false };
			this.#set.push(t);
			return t;
		};
		g.clearTimeout = clear;
		g.clearInterval = clear;
	}

	uninstall(): void {
		Object.assign(globalThis, this.#saved);
		this.#saved = null;
		this.#set.length = 0;
	}

	/** The timers set and not yet run or cleared. */
	pending(): Timer[] {
		return this.#set.filter((t) => !t.cleared);
	}

	/** The pending timers due by `at`, the earliest first. */
	due_by(at: number): Timer[] {
		return this.pending()
			.filter((t) => t.due <= at)
			.sort((a, b) => a.due - b.due);
	}

	/**
	 * Runs the timers due by `at`, the earliest first, and those they set that are due by then too;
	 * how many ran. A timer due later is left pending.
	 */
	fire_due(at: number): number {
		let ran = 0;
		for (let t = this.due_by(at)[0]; t !== undefined; t = this.due_by(at)[0]) {
			if (++ran > 100)
				throw new Error('formal rig: timers due by now keep setting timers due by now');
			this.fire(t);
		}
		return ran;
	}

	/** Runs `t` once, as its time came. */
	fire(t: Timer): void {
		if (t.cleared) throw new Error('formal rig: a timer fired after it was cleared');
		t.cleared = true;
		t.fn();
	}
}

/** What the code says on the console while a walk runs: each message, with what it carries. */
export class Said {
	readonly lines: { level: string; text: string; cause: unknown }[] = [];
	#saved: Record<string, unknown> | null = null;

	install(): void {
		const c = console as unknown as Record<string, unknown>;
		this.#saved = { error: c.error, warn: c.warn };
		for (const level of ['error', 'warn'])
			c[level] = (text: unknown, cause?: unknown) =>
				this.lines.push({ level, text: String(text), cause });
	}

	uninstall(): void {
		Object.assign(console, this.#saved);
		this.#saved = null;
	}

	/** The messages said with `code`. */
	with(code: string): { level: string; text: string; cause: unknown }[] {
		return this.lines.filter((l) => l.text.includes(code));
	}
}

/** Lets the code's microtasks run out: a task of the event loop, then the next. */
export async function settle(): Promise<void> {
	for (let i = 0; i < 2; i++) await new Promise<void>((r) => setImmediate(r));
}

/**
 * Walks every one of `plan`'s walks with `walk` (what differed on that walk, or null); what
 * differed, each with its walk's steps.
 */
export async function walk_all(
	name: string,
	plan: Plan,
	walk: (path: number[]) => Promise<string | null> | string | null,
	describe: (s: State, t: State) => string,
	stop_at_first: boolean
): Promise<string[]> {
	const started = performance.now();
	const out: string[] = [];
	for (const path of plan.walks) {
		const d = await walk(path);
		if (d === null) continue;
		const steps = path
			.slice(1)
			.map((s, i) => `  ${i + 1}. ${describe(plan.states[path[i]!]!, plan.states[s]!)}`);
		out.push(`${d}\n${steps.join('\n')}`);
		if (stop_at_first) break;
	}
	const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
	const s = ((performance.now() - started) / 1000).toFixed(1);
	process.stdout.write(`formal rig ${name}: ${plan.walks.length} walks, ${steps} steps, ${s} s\n`);
	return out;
}

/** The planted bugs `name`'s rig must tell apart: neither in `today` nor `unseen`. */
export function told(name: string): string[] {
	const { today, planted, unseen } = rig_of(name);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
}
