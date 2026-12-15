/**
 * THE COLLECTION RIG (internal/notes/FORMAL.md, "Rigs"): the real `Collection`
 * (packages/content/src/collection-base.ts) driven along every step of the design
 * ContentCollection (internal/formal/designs/ContentCollection.tla), over a live source of the
 * rig's own, comparing the source calls it makes, its live connections, its retry timers, its
 * catalog, what it says and what its reads answer with the design's state after each step.
 *
 * Each walk builds a fresh collection in a module run of its own (`defineRun`), so a newer run of
 * that module replaces it. The source is the rig's: `init` and `refs` wait on a gate the rig opens
 * with the design's outcome (`refs` answers the version the source had when it was called), and
 * `live` gives an iterator whose pulls the rig answers when the design's loop takes them: a change,
 * a drop (the pull throws) or the end. Changes made while none is pulled fold into one.
 */
import { vi } from 'vitest';
import { defineRun } from '@ogygia/machine';
import { content, type Source } from '../src/index.ts';
import { COLLECTION, type Collection } from '../src/collection-base.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'ContentCollection';

type State = {
	life: string;
	visit: number;
	init: string;
	st: string[];
	fw: string[];
	ver: number[];
	cat: number;
	src: number;
	conn: string;
	pend: boolean;
	timer: boolean[];
	endv: number;
	said: number;
	fails: number;
	faults: number;
	refusals: number;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const READS: ReadonlySet<string> = new Set(['first', 'plain', 'again', 'apply']);
const LOADING: ReadonlySet<string> = new Set(['init', 'read']);
const PATH = '/app/src/lib/formal-rig.server.ts';

/** The step from `s` to `t`, by what it changed; `v` is the visit it is of (0 for none). */
type Step = { kind: string; v: number; ok?: boolean };

function step_of(s: State, t: State): Step {
	const visits = s.fw.map((_, i) => i + 1);
	if (s.life !== t.life && t.life === 'disposed') return { kind: 'dispose', v: s.visit };
	if (t.visit !== s.visit || t.refusals !== s.refusals) return { kind: 'read', v: t.visit };
	const restart = visits.find(
		(v) => !LOADING.has(s.st[v - 1]!) && s.st[v - 1] !== 'ok' && LOADING.has(t.st[v - 1]!)
	);
	if (restart !== undefined) return { kind: 'read', v: restart };
	if (t.src !== s.src) return { kind: 'edit', v: 0 };
	if (s.conn === 'open' && t.faults > s.faults)
		return { kind: t.conn === 'dropped' ? 'drop' : 'end', v: 0 };
	if (s.init === 'out' && t.init !== 'out') return { kind: 'init', v: 0, ok: t.init === 'ok' };
	const lands = visits.find((v) => READS.has(s.fw[v - 1]!) && !READS.has(t.fw[v - 1]!));
	if (lands !== undefined) return { kind: 'lands', v: lands, ok: t.fails === s.fails };
	const fires = visits.find((v) => s.timer[v - 1] && !t.timer[v - 1]);
	if (fires !== undefined && s.fw[fires - 1] !== 'listen') return { kind: 'fires', v: fires };
	const listen = visits.find((v) => s.fw[v - 1] === 'listen');
	if (listen !== undefined) return { kind: 'listen', v: listen };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const describe_step = (step: Step) =>
	step.ok === undefined
		? `${step.kind}${step.v ? ` ${step.v}` : ''}`
		: `${step.kind}${step.v ? ` ${step.v}` : ''} ${step.ok ? 'returns' : 'throws'}`;

/** A source call out: what it answers once the rig opens its gate. */
type Gate = { ver: number; open: (ok: boolean) => void };
/** A live iterator the collection subscribed: its state as the rig set it, a change folded while
 *  none was pulled, and the pull out on it. */
type Live = {
	status: 'open' | 'dropped' | 'ended' | 'closed';
	dirty: boolean;
	pull: PromiseWithResolvers<IteratorResult<unknown>> | null;
};
/** A read of the collection: the visit whose start it waits on, and how it settled. */
type Reader = { v: number; settled: 'no' | 'ok' | 'failed'; checked: boolean };

/** One walk's world: the source, the calls it is out on, and the collection. */
class World {
	src = 1;
	readonly inits: Gate[] = [];
	readonly refs: Gate[] = [];
	readonly lives: Live[] = [];
	readonly readers: Reader[] = [];
	readonly said: string[] = [];
	readonly by_visit = new Map<number, Gate>();
	readonly collection: Collection;

	constructor() {
		const source: Source = {
			init: () => this.#gated(this.inits).then(() => undefined),
			refs: () =>
				this.#gated(this.refs).then((ver) =>
					ver === 0 ? [] : [{ id: 'entry', data: { version: ver } }]
				),
			get: async () => null,
			live: () => ({ [Symbol.asyncIterator]: () => this.#iterator() })
		};
		const handle = defineRun(PATH)(() => content({ loader: source }))();
		this.collection = (handle as unknown as Record<symbol, Collection>)[COLLECTION]!;
	}

	#gated(gates: Gate[]): Promise<number> {
		const ver = this.src;
		const gate = Promise.withResolvers<number>();
		gates.push({
			ver,
			open: (ok) => (ok ? gate.resolve(ver) : gate.reject(new Error('the source threw')))
		});
		return gate.promise;
	}

	#iterator(): AsyncIterator<unknown> {
		const live: Live = { status: 'open', dirty: false, pull: null };
		this.lives.push(live);
		return {
			next: () => {
				live.pull = Promise.withResolvers();
				return live.pull.promise;
			},
			return: async () => {
				live.status = 'closed';
				live.pull?.resolve({ done: true, value: undefined });
				live.pull = null;
				return { done: true, value: undefined };
			}
		};
	}

	/** The live iterator the source answers now: the last one not closed. */
	live(): Live | undefined {
		return this.lives.findLast((l) => l.status !== 'closed');
	}

	/** A newer visit started: the reads still waiting on an earlier one's start wait on its. */
	follow(v: number): void {
		for (const reader of this.readers) if (reader.settled === 'no') reader.v = v;
	}

	read(v: number): void {
		const reader: Reader = { v, settled: 'no', checked: false };
		this.readers.push(reader);
		this.collection.ready().then(
			() => void (reader.settled = 'ok'),
			() => void (reader.settled = 'failed')
		);
	}
}

const quiet = async (): Promise<void> => {
	for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

/** Takes `step` on the code; what differs from the design's `t` after it, or null. */
async function take(w: World, step: Step, s: State, t: State): Promise<string | null> {
	const inits = w.inits.length;
	const refs = w.refs.length;
	const lives = w.lives.length;
	switch (step.kind) {
		case 'read':
			if (t.visit > s.visit) w.follow(t.visit);
			w.read(step.v);
			break;
		case 'dispose':
			defineRun(PATH);
			break;
		case 'edit': {
			w.src++;
			const live = w.live();
			if (live?.status === 'open') live.dirty = true;
			break;
		}
		case 'drop':
		case 'end':
			w.live()!.status = step.kind === 'drop' ? 'dropped' : 'ended';
			break;
		case 'init':
			w.inits.at(-1)!.open(step.ok!);
			break;
		case 'lands': {
			const gate = w.by_visit.get(step.v)!;
			w.by_visit.delete(step.v);
			gate.open(step.ok!);
			break;
		}
		case 'listen': {
			const live = w.live();
			const pull = live?.pull;
			if (!live || !pull) return 'the code has no pull out on its connection';
			live.pull = null;
			if (live.dirty) {
				live.dirty = false;
				pull.resolve({ done: false, value: 1 });
			} else if (live.status === 'dropped') pull.reject(new Error('the connection dropped'));
			else if (live.status === 'ended') pull.resolve({ done: true, value: undefined });
			else return 'the rig has nothing to answer the pull with';
			break;
		}
		case 'fires':
			await vi.advanceTimersByTimeAsync(61_000);
			break;
		default:
			throw new Error(`formal rig: no step ${step.kind}`);
	}
	await quiet();
	const started_init = s.init !== 'out' && t.init === 'out' ? 1 : 0;
	if (w.inits.length - inits !== started_init)
		return `the code called init ${w.inits.length - inits} times, the design ${started_init}`;
	const reads = t.fw
		.map((f, i) => i + 1)
		.filter((v) => READS.has(t.fw[v - 1]!) && !READS.has(s.fw[v - 1]!));
	const fresh = w.refs.slice(refs);
	if (fresh.length !== reads.length)
		return `the code called refs ${fresh.length} times, the design ${reads.length}`;
	for (const [i, v] of reads.entries()) {
		if (fresh[i]!.ver !== t.ver[v - 1])
			return `visit ${v}'s read reads version ${fresh[i]!.ver}, the design ${t.ver[v - 1]}`;
		w.by_visit.set(v, fresh[i]!);
	}
	const subscribed = t.conn === 'open' && s.conn === 'none' ? 1 : 0;
	if (w.lives.length - lives !== subscribed)
		return `the code subscribed ${w.lives.length - lives} times, the design ${subscribed}`;
	return null;
}

/** What differs between the collection's catalog, connections, timers, reads and what it said, and
 *  the design's `t`. */
function world_differs(w: World, t: State): string | null {
	const open = w.lives.filter((l) => l.status === 'open').length;
	const want_open = t.conn === 'open' ? 1 : 0;
	if (open !== want_open) return `the code holds ${open} open connections, the design ${want_open}`;
	const timers = vi.getTimerCount();
	const want_timers = t.timer.filter(Boolean).length;
	if (timers !== want_timers)
		return `the code waits on ${timers} retries, the design ${want_timers}`;
	const catalog = w.collection.snapshot().map((e) => (e.data as { version: number }).version);
	const want_catalog = t.cat === 0 ? [] : [t.cat];
	if (JSON.stringify(catalog) !== JSON.stringify(want_catalog))
		return `the catalog holds ${JSON.stringify(catalog)}, the design ${JSON.stringify(want_catalog)}`;
	const dropped = w.said.filter((m) => m.includes('content_live_source_failed')).length;
	const other = w.said.filter((m) => !m.includes('content_live_source_failed'));
	if (other.length > 0) return `the code said ${JSON.stringify(other)}`;
	if (dropped !== t.said)
		return `content_live_source_failed was said ${dropped} times, the design ${t.said}`;
	for (const reader of w.readers) {
		if (reader.checked) continue;
		const st = t.st[reader.v - 1]!;
		const want = LOADING.has(st) ? 'no' : st === 'ok' ? 'ok' : 'failed';
		if (reader.settled !== want)
			return `a read of visit ${reader.v} settled ${reader.settled}, the design ${want}`;
		if (want !== 'no') reader.checked = true;
	}
	return null;
}

/** Walks `path` of `plan` with a fresh collection; what differed, or null. */
async function walk(plan: Plan, path_: number[]): Promise<string | null> {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
	const w = new World();
	const spied = vi
		.spyOn(console, 'error')
		.mockImplementation((m: unknown) => void w.said.push(String(m)));
	try {
		for (let i = 1; i < path_.length; i++) {
			const s = plan.states[path_[i - 1]!]!;
			const t = plan.states[path_[i]!]!;
			const step = step_of(s, t);
			const d = (await take(w, step, s, t)) ?? world_differs(w, t);
			if (d !== null) return `step ${i} (${describe_step(step)}): ${d}`;
		}
		return null;
	} finally {
		spied.mockRestore();
		defineRun(PATH);
		vi.clearAllTimers();
		vi.useRealTimers();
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
