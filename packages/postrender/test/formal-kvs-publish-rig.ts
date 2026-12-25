/**
 * THE KVS PUBLISH RIG (internal/notes/FORMAL.md, "Rigs"): two real publishers
 * (packages/postrender/src/kvs.ts `publisher`, its lease, its ordered queue, its ETag retry and
 * its sweep) driven along every step of the design KvsPublish
 * (internal/formal/designs/KvsPublish.tla), comparing each process's state, what it believes is
 * left of its lease, its queue, the lease store's holder, the store's keys and whether its batch's
 * ETag is still the store's with the design's state after each step.
 *
 * Each walk makes p1 and p2 over one fake KeyValueStore and one fake lease store. A process's
 * take of the lease (`put` `ifAbsent`) waits until the design's Take; its release (`delete` with
 * its token) lands at once, fenced as the real one. `describe` answers at once (the design's
 * Attempt reads the ETag), and `update` waits until the design's Lands: it applies its ops when its
 * ETag is still the store's, else answers stale (a 409). Each process waits its turns on the rig's
 * own `wait`, which the design's Attempt and Release let go, and reads its own clock, which Wanes
 * moves past the lease's safe margin. One op is one batch (`batchKeys: 1`), as the design's. Build
 * 1's store also holds a key no step touches, so the sweep always has a key to delete (the code
 * skips an update with no ops; the design has no empty sweep).
 */
import { vi } from 'vitest';
import { PUBLISH_ATTEMPT_MS, PUBLISH_LEASE_SEC } from '../src/defaults.ts';
import { kvs_keys, publisher, type Publisher, type QueuedOp } from '../src/kvs.ts';
import { build8 } from '../src/tags.ts';
import type { KvsState } from '../src/targets/kvs-limits.ts';
import type { KvOp, MetaStore } from '../src/types.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'KvsPublish';

type P = 'p1' | 'p2';
type Op = { key: string; val: string; b: string };
type State = {
	proc: Record<P, string>;
	held: Record<P, string>;
	out: Record<P, Op[]>;
	fresh: Record<P, boolean>;
	safe: Record<P, boolean>;
	lease: string;
	waned: boolean;
	kvs: { ptr: string; n1: string; n2: string };
	build: string;
	slot2: string;
	drained: boolean;
	truth: string;
	shown: boolean;
	other: boolean;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const PROCS: readonly P[] = ['p1', 'p2'];
const APP = 'app';
const B1 = build8('rig-build-one');
const B2 = build8('rig-build-two');
const KEY = {
	n1: `${kvs_keys.nodes(APP, B1)}p.k`,
	n2: `${kvs_keys.nodes(APP, B2)}p.k`,
	ptr: kvs_keys.pointer(APP)
};
/** Build 1's key no step touches (see the head). */
const UNTOUCHED = `${kvs_keys.nodes(APP, B1)}p.untouched`;

const flush = async () => {
	for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r));
};

type Update = { p: P; ops: readonly KvOp[]; etag: string; answer: (r: 'ok' | 'stale') => void };

class Rig {
	readonly kv = new Map<string, string>();
	etag = 1;
	lease: { value: string; holder: P } | null = null;
	readonly takes = new Map<P, { value: string; resolve: (got: boolean) => void }>();
	readonly turns = new Map<P, () => void>();
	readonly updates: Update[] = [];
	readonly clock: Record<P, number> = { p1: 0, p2: 0 };
	readonly pubs = {} as Record<P, Publisher>;
	readonly warns: unknown[][] = [];

	start(s: State): void {
		this.kv.set(KEY.ptr, B1);
		this.kv.set(UNTOUCHED, 'v');
		if (s.kvs.n1 !== 'none') this.kv.set(KEY.n1, s.kvs.n1);
		for (const p of PROCS) {
			const lease: MetaStore = {
				get: async () => this.lease?.value ?? null,
				put: (_key, value) =>
					new Promise<boolean>((resolve) => {
						this.takes.set(p, { value, resolve });
					}),
				delete: async (_key, if_value) => {
					if (this.lease === null) return false;
					if (if_value !== undefined && this.lease.value !== if_value) return false;
					this.lease = null;
					return true;
				}
			};
			this.pubs[p] = publisher({
				name: `rig-${p}`,
				app: APP,
				lease,
				now: () => this.clock[p],
				batchKeys: 1,
				wait: () =>
					new Promise<void>((r) => {
						this.turns.set(p, r);
					}),
				store: {
					describe: async (): Promise<KvsState> => ({ etag: String(this.etag), bytes: 0 }),
					update: (ops, etag) =>
						new Promise<'ok' | 'stale'>((answer) => {
							this.updates.push({ p, ops, etag, answer });
						}),
					list: (prefix) => {
						const keys = [...this.kv.keys()].filter((k) => k.startsWith(prefix));
						return (async function* () {
							yield* keys;
						})();
					}
				}
			});
		}
	}

	take(p: P): void {
		const t = this.takes.get(p)!;
		this.takes.delete(p);
		this.lease = { value: t.value, holder: p };
		t.resolve(true);
	}

	turn(p: P): void {
		const r = this.turns.get(p)!;
		this.turns.delete(p);
		r();
	}

	lands(p: P): void {
		const at = this.updates.findIndex((u) => u.p === p);
		const u = this.updates.splice(at, 1)[0]!;
		if (u.etag !== String(this.etag)) return u.answer('stale');
		for (const op of u.ops) {
			if ('put' in op) this.kv.set(op.put, op.value);
			else this.kv.delete(op.delete);
		}
		this.etag++;
		u.answer('ok');
	}

	/** The design's node key the edges read: the pointer's build's. */
	slot(s: State): string {
		return this.kv.get(KEY.ptr) === B1 ? KEY.n1 : KEY[s.slot2 as 'n1' | 'n2'];
	}
}

type Step =
	| { kind: 'req'; p: P }
	| { kind: 'deploy' }
	| { kind: 'drain' }
	| { kind: 'changes' }
	| { kind: 'wanes'; p: P }
	| { kind: 'expires' }
	| { kind: 'other' }
	| { kind: 'take'; p: P }
	| { kind: 'attempt'; p: P }
	| { kind: 'lands'; p: P }
	| { kind: 'release'; p: P };

function step_of(s: State, t: State): Step {
	if (t.build !== s.build) return { kind: 'deploy' };
	if (t.drained && !s.drained) return { kind: 'drain' };
	if (t.truth !== s.truth) return { kind: 'changes' };
	if (t.waned && !s.waned) return { kind: 'wanes', p: PROCS.find((p) => t.held[p] !== s.held[p])! };
	if (t.other && !s.other) return { kind: 'other' };
	for (const p of PROCS) {
		if (s.proc[p] === 'idle' && t.proc[p] === 'has') return { kind: 'take', p };
		if (s.proc[p] === 'sending' && t.proc[p] === 'has') return { kind: 'lands', p };
		if (s.proc[p] === 'has' && t.proc[p] === 'sending') return { kind: 'attempt', p };
		if (s.proc[p] === 'has' && t.proc[p] === 'idle')
			return s.out[p].length === 0 ? { kind: 'release', p } : { kind: 'attempt', p };
	}
	for (const p of PROCS) if (t.out[p].length > s.out[p].length) return { kind: 'req', p };
	if (t.shown && !s.shown) return { kind: 'req', p: 'p1' };
	return { kind: 'expires' };
}

/** A queued op as the design's `[key, val]`. */
function op_of(op: QueuedOp): string {
	if ('sweep' in op) return op.sweep === kvs_keys.nodes(APP, B1) ? 'sweep' : `sweep ${op.sweep}`;
	const key = op_key_name('put' in op ? op.put : op.delete);
	if (!('put' in op)) return `${key}=none`;
	return `${key}=${key === 'ptr' ? build_name(op.value) : op.value}`;
}

const op_key_name = (k: string): string => {
	if (k === KEY.n1) return 'n1';
	if (k === KEY.n2) return 'n2';
	if (k === KEY.ptr) return 'ptr';
	return k;
};
const build_name = (v: string | undefined): string => {
	if (v === B1) return 'b1';
	if (v === B2) return 'b2';
	return v ?? 'none';
};

function differs(rig: Rig, t: State): string | null {
	if (rig.warns.length) return `the publisher said ${String(rig.warns[0]![0])}`;
	for (const p of PROCS) {
		const pub = rig.pubs[p];
		if (pub.run.$kind !== t.proc[p]) return `${p} is ${pub.run.$kind}, the design's ${t.proc[p]}`;
		const held = pub.leaseLeft();
		if (held !== t.held[p]) return `${p} holds ${held} of its lease, the design's ${t.held[p]}`;
		const got = pub.queued().map(op_of);
		const want = t.out[p].map((o) => (o.key === 'sweep' ? 'sweep' : `${o.key}=${o.val}`));
		if (JSON.stringify(got) !== JSON.stringify(want))
			return `${p} queues ${JSON.stringify(got)}, the design's ${JSON.stringify(want)}`;
		const u = rig.updates.find((x) => x.p === p);
		if ((t.proc[p] === 'sending') !== (u !== undefined))
			return `${p} has ${u ? 'an' : 'no'} update out, the design's ${t.proc[p]}`;
		if (u && (u.etag === String(rig.etag)) !== t.fresh[p])
			return `${p}'s batch ETag is ${u.etag === String(rig.etag) ? '' : 'not '}the store's, the design's ${t.fresh[p]}`;
	}
	const holder = rig.lease?.holder ?? 'none';
	if (holder !== t.lease) return `the lease is ${holder}'s, the design's ${t.lease}`;
	const kvs = {
		ptr: build_name(rig.kv.get(KEY.ptr)),
		n1: rig.kv.get(KEY.n1) ?? 'none',
		n2: rig.kv.get(KEY.n2) ?? 'none'
	};
	if (JSON.stringify(kvs) !== JSON.stringify(t.kvs))
		return `the store holds ${JSON.stringify(kvs)}, the design's ${JSON.stringify(t.kvs)}`;
	return null;
}

async function apply(rig: Rig, step: Step, s: State): Promise<void> {
	switch (step.kind) {
		case 'req': {
			const slot = rig.slot(s);
			rig.pubs[step.p].repair(slot, rig.kv.get(slot) ?? null, s.truth);
			break;
		}
		case 'deploy':
			rig.pubs.p1.deploy(B2, [{ put: KEY.n2, value: s.truth }]);
			break;
		case 'drain':
			rig.pubs.p1.sweep(B1);
			break;
		case 'changes':
			break;
		case 'other':
			rig.etag++;
			break;
		case 'wanes':
			rig.clock[step.p] += PUBLISH_LEASE_SEC * 1000 - PUBLISH_ATTEMPT_MS + 1;
			break;
		case 'expires':
			rig.lease = null;
			break;
		case 'take':
			rig.take(step.p);
			break;
		case 'attempt':
		case 'release':
			rig.turn(step.p);
			break;
		case 'lands':
			rig.lands(step.p);
			break;
	}
	await flush();
}

async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const rig = new Rig();
	const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		rig.warns.push(a);
	});
	try {
		const first = plan.states[path[0]!]!;
		rig.start(first);
		await flush();
		const at_start = differs(rig, first);
		if (at_start) return `at the start: ${at_start}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			const step = step_of(s, t);
			await apply(rig, step, s);
			const d = differs(rig, t);
			if (d !== null) return `step ${i}, ${JSON.stringify(step)}: ${d}`;
		}
		return null;
	} finally {
		warn.mockRestore();
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = process.hrtime.bigint();
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map(
					(x, i) =>
						`  ${i + 1}. ${JSON.stringify(step_of(plan.states[path[i]!]!, plan.states[x]!))}`
				);
			out.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const s = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${s} s\n`);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
}

export function rig_teardown(): void {
	vi.useRealTimers();
}
