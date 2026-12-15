/**
 * THE BUILD END RIG (internal/notes/FORMAL.md, "Rigs"): the real `BuildEnd`
 * (packages/image/src/vite/build-end.ts) driven along every step of the design ImageBuildEnd
 * (internal/formal/designs/ImageBuildEnd.tla), its hooks called the way the plugin's hooks call
 * them (packages/image/src/vite/index.ts), comparing what each one answers, which end it runs and
 * when, what it says, and the pages Kit's adapter publishes, with the design's state after each
 * step.
 *
 * Each walk starts from a fresh `BuildEnd`. An app build's first and last hooks are `open` and
 * `close` with a context of its own; its server leg is `leg()` and `start()`, again on each edit,
 * and is written with an end of the rig's own, the stand-in for `write_built`: it waits on a gate
 * the rig opens with the design's outcome, then points the leg's pages at their files (or, failing
 * under watch, removes those that still hold the leg's mark, as the plugin's `writeBundle` does),
 * names a file, and returns or throws. Kit is the rig's too: it prerenders a leg's pages into its
 * one output folder (marked, but in a late round), and its adapter publishes that folder.
 */
import { vi } from 'vitest';
import { BuildEnd, type End, type Names, type ServerLeg } from '../src/vite/build-end.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'ImageBuildEnd';

type Page = { by: number; round: number; marked: boolean };
type Call = { a: number; b: number; h: number; late: boolean; by: string; sees: boolean };
type Last = {
	kind: string;
	b: number;
	short: boolean;
	late: boolean;
	threw: boolean;
	ok: boolean;
	eok: boolean;
};
type State = {
	watch: boolean;
	leg: string[];
	out: Page[];
	pub: { by: number; page: Page };
	call: Call;
	owedsaid: number;
	last: Last;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const EMPTY: Page = { by: 0, round: 0, marked: false };

/** The step that calls an end, by who calls it. */
const HOOK_OF: Readonly<Record<string, string>> = {
	close: 'close',
	written: 'written',
	restart: 'edit'
};

/** The step from `s` to `t`, by what it changed. */
type Step = { kind: string; b: number; ok?: boolean };

function step_of(s: State, t: State): Step {
	if (s.call.by === 'none' && t.call.by !== 'none') {
		return { kind: HOOK_OF[t.call.by]!, b: t.call.h };
	}
	if (s.call.by !== 'none' && t.call.by === 'none')
		return { kind: 'lands', b: s.call.h, ok: t.last.eok };
	if (t.last.kind === 'start' && s.leg[t.last.b - 1] !== 'none')
		return { kind: 'edit', b: t.last.b };
	return { kind: t.last.kind, b: t.last.b };
}

const describe_step = (step: Step) =>
	step.kind === 'lands'
		? `the end of app build ${step.b} ${step.ok ? 'returns' : 'throws'}`
		: `${step.kind} ${step.b}`;

/** A hook the code was called for, as it settles. */
type Hook = { kind: string; b: number; done: boolean; ok: boolean; value: unknown };

function watched(kind: string, b: number, p: Promise<unknown>): Hook {
	const hook: Hook = { kind, b, done: false, ok: false, value: undefined };
	p.then(
		(value) => Object.assign(hook, { done: true, ok: true, value }),
		(value: unknown) => Object.assign(hook, { done: true, ok: false, value })
	);
	return hook;
}

/** The end out: whose leg it is, what it was handed, and its gate. */
type Out = { b: number; late: boolean; sees: boolean; open: (ok: boolean) => void };

/** One walk's world: the code, the hooks' contexts, Kit's folder and what its adapter published. */
class World {
	readonly code = new BuildEnd();
	readonly apps = new Map<number, object>();
	readonly legs = new Map<number, ServerLeg>();
	readonly rounds = new Map<number, number>();
	/** What each leg's last `start()` answered: its run is late. */
	readonly lates = new Map<number, boolean>();
	readonly ends = new Map<number, End>();
	folder: Page = EMPTY;
	published: Page | null = null;
	out: Out | null = null;
	hook: Hook | null = null;
	watch = false;
	said: string[] = [];

	end_of(b: number): End {
		let end = this.ends.get(b);
		if (end === undefined) {
			end = async (names: Names, late: boolean) => {
				const gate = Promise.withResolvers<boolean>();
				this.out = { b, late, sees: names.size > 0, open: gate.resolve };
				const ok = await gate.promise;
				names.set(`leg ${b}, end ${names.size + 1}`, 'named');
				const mine = this.folder.by === b && this.folder.marked && !late;
				if (ok) {
					if (mine) this.folder = { ...this.folder, marked: false };
					return;
				}
				if (mine && this.watch) this.folder = EMPTY;
				throw new Error('a file was not made');
			};
			this.ends.set(b, end);
		}
		return end;
	}
}

const quiet = async (): Promise<void> => {
	for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

const page_text = (p: Page) =>
	p.by === 0 ? 'no page' : `leg ${p.by}'s round ${p.round}${p.marked ? ', marked' : ''}`;
const same = (p: Page | null, q: Page | null) =>
	p === null || q === null
		? p === q
		: p.by === q.by && p.round === q.round && p.marked === q.marked;

/** What differs between the end out, or the hook that called it, and the design's `t`. */
function call_differs(w: World, t: State): string | null {
	const out = w.out;
	if (t.call.by === 'none') return out === null ? null : `the code runs leg ${out.b}'s end`;
	if (out === null) return `the code runs no end, the design leg ${t.call.b}'s`;
	const code = { b: out.b, late: out.late, sees: out.sees };
	const want = { b: t.call.b, late: t.call.late, sees: t.call.sees };
	if (JSON.stringify(code) !== JSON.stringify(want))
		return `the end out is ${JSON.stringify(code)}, the design's ${JSON.stringify(want)}`;
	return w.hook?.done ? `the ${w.hook.kind} hook settled while its end runs` : null;
}

/** What differs between the settled hook and the design's `t.last`. */
function hook_differs(w: World, t: State): string | null {
	const hook = w.hook;
	if (hook === null) return null;
	if (!hook.done) return `the ${hook.kind} hook has not settled`;
	if (hook.kind === 'start' && hook.ok) w.lates.set(hook.b, hook.value === true);
	const last = t.last;
	const code =
		hook.kind === 'start'
			? { threw: !hook.ok, late: hook.ok ? hook.value : last.late }
			: { ok: hook.ok };
	const want = hook.kind === 'start' ? { threw: last.threw, late: last.late } : { ok: last.ok };
	return JSON.stringify(code) === JSON.stringify(want)
		? null
		: `the ${hook.kind} hook settled ${JSON.stringify(code)}, the design ${JSON.stringify(want)}`;
}

/** Takes `step` on the code; what differs from the design's `t` after it, or null. */
async function take(w: World, step: Step, t: State): Promise<string | null> {
	const { b } = step;
	switch (step.kind) {
		case 'open': {
			const app = {};
			w.apps.set(b, app);
			const short = w.code.open(app);
			return short === t.last.short ? null : `open answered ${short}, the design ${t.last.short}`;
		}
		case 'close':
			w.hook = watched('close', b, w.code.close(w.apps.get(b)!));
			break;
		case 'start': {
			const leg = w.code.leg(t.watch);
			if (leg === null) return 'the code gives the bundle no leg';
			w.legs.set(b, leg);
			w.rounds.set(b, 1);
			w.hook = watched('start', b, leg.start());
			break;
		}
		case 'edit':
			w.rounds.set(b, w.rounds.get(b)! + 1);
			w.hook = watched('start', b, w.legs.get(b)!.start());
			break;
		case 'written':
			w.hook = watched('written', b, w.legs.get(b)!.written(w.end_of(b), true));
			break;
		case 'lands': {
			const out = w.out!;
			w.out = null;
			out.open(step.ok!);
			break;
		}
		case 'prerender': {
			w.folder = { by: b, round: w.rounds.get(b)!, marked: !w.lates.get(b) };
			return null;
		}
		case 'adapt':
			w.published = w.folder;
			return null;
		case 'other':
		case 'compile':
			return null;
		default:
			throw new Error(`formal rig: no step ${step.kind}`);
	}
	await quiet();
	const d = call_differs(w, t);
	if (d !== null || t.call.by !== 'none') return d;
	const h = hook_differs(w, t);
	w.hook = null;
	return h;
}

/** What differs between Kit's folder, what its adapter published and what was said, and `t`. */
function world_differs(w: World, t: State): string | null {
	const folder = t.out[0]!;
	if (!same(w.folder, folder))
		return `Kit's folder holds ${page_text(w.folder)}, the design's ${page_text(folder)}`;
	const pub = t.pub.by === 0 ? null : t.pub.page;
	if (!same(w.published, pub))
		return `the adapter published ${w.published ? page_text(w.published) : 'nothing'}, the design ${pub ? page_text(pub) : 'nothing'}`;
	const owed = w.said.filter((m) => m.includes('image_owed_end')).length;
	const other = w.said.filter((m) => !m.includes('image_owed_end'));
	if (other.length > 0) return `the code said ${JSON.stringify(other)}`;
	return owed === t.owedsaid
		? null
		: `image_owed_end was said ${owed} times, the design ${t.owedsaid}`;
}

/** Walks `path` of `plan` with a fresh `BuildEnd`; what differed, or null. */
async function walk(plan: Plan, path_: number[]): Promise<string | null> {
	const w = new World();
	w.watch = plan.states[path_[0]!]!.watch;
	const spied = vi
		.spyOn(console, 'warn')
		.mockImplementation((m: unknown) => void w.said.push(String(m)));
	try {
		for (let i = 1; i < path_.length; i++) {
			const s = plan.states[path_[i - 1]!]!;
			const t = plan.states[path_[i]!]!;
			const step = step_of(s, t);
			const d = (await take(w, step, t)) ?? world_differs(w, t);
			if (d !== null) return `step ${i} (${describe_step(step)}): ${d}`;
		}
		return null;
	} finally {
		spied.mockRestore();
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const started = performance.now();
	const out: string[] = [];
	for (const path_ of plan.walks) {
		const d = await walk(plan, path_);
		if (d === null) continue;
		const steps = path_
			.slice(1)
			.map(
				(s, i) => `  ${i + 1}. ${describe_step(step_of(plan.states[path_[i]!]!, plan.states[s]!))}`
			);
		out.push(`${d}\n${steps.join('\n')}`);
		if (stop_at_first) break;
	}
	const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
	const s = ((performance.now() - started) / 1000).toFixed(1);
	process.stdout.write(`formal rig ${NAME}: ${plan.walks.length} walks, ${steps} steps, ${s} s\n`);
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { today, planted, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};
