/**
 * THE LOCK RIG (internal/notes/FORMAL.md, "Rigs"): a real `lock()` driven along every step of the
 * design Lock (internal/formal/designs/Lock.tla). The lines it walks: `take()` while the lock is
 * free and while it is held, `seize()`, `acquire(signal)` and `acquire()` that wait their turn, a
 * waiter's signal aborting, and `free(token)` by the holder (with and without waiters) and by an
 * owner whose token went stale.
 *
 * Each walk has a lock of its own. The owners are the rig's: each keeps the token the code gave it,
 * and each ask is the rig's call of `acquire`, held until the code settles it. An ask carries a
 * signal when a later step of the walk aborts it, and otherwise when its ticket is odd, so both
 * the `acquire(signal)` and the `acquire()` that waits are walked. A take and a seize from a state
 * where a take would not change what the design keeps of the last take are one step of the graph;
 * the rig takes the seize on even steps and the take on odd ones. The design's take of a free lock
 * by its last owner is `acquire(signal)`, which takes it at once, so the code's fast path is walked
 * too (an acquire that waits is the design's own step).
 *
 * After each step the code's microtasks run out (`settle`), and it compares: `held`; each owner's
 * token (one the design's token stands for, and a token the code gave is never given again); each
 * ask's outcome (waiting, granted in the design's order, or rejected with its own signal's reason);
 * the abort listeners each ask's signal holds (one while it waits, none once it settled); the
 * timers set (none); and that the code said nothing. Then it takes steps that change nothing in the
 * design and compares again: `take()` while held gives null, an `acquire` whose signal already
 * aborted rejects with its reason, and a `free` of every token the code gave that does not hold the
 * lock is refused.
 */
import { getEventListeners } from 'node:events';
import { lock, type Lock, type LockToken } from '../src/index.ts';
import { Said, settle, Timers, walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'Lock';

type Wait = { owner: string; ticket: number };
type S = {
	cur: number;
	minted: number;
	tok: Record<string, number>;
	queue: Wait[];
	asks: number;
	granted: number[];
	took: { held: boolean; got: boolean };
	aborted: number[];
};

type Kind = 'take' | 'take_held' | 'seize' | 'ask' | 'abort' | 'free';

type Ask = {
	readonly owner: string;
	readonly ticket: number;
	readonly ac: AbortController | null;
	readonly reason: object;
	state: 'waiting' | 'got' | 'rejected';
	token: LockToken | null;
	rejected_with: unknown;
	handed: boolean;
};

const owners_of = (s: S): string[] => Object.keys(s.tok).sort();

/** Who takes, seizes or frees on the step from `s` to `t`: the owner whose token changed. */
function mover(s: S, t: S, kind: Kind): string {
	const os = owners_of(s);
	if (kind === 'free') return os.find((o) => s.tok[o] !== 0 && t.tok[o] === 0)!;
	if (kind === 'ask') return t.queue.at(-1)!.owner;
	if (kind === 'abort') {
		const ticket = t.aborted.find((x) => !s.aborted.includes(x))!;
		return s.queue.find((w) => w.ticket === ticket)!.owner;
	}
	return os.find((o) => s.tok[o] !== t.tok[o]) ?? os.find((o) => s.tok[o] === 0)!;
}

const same_took = (a: S['took'], b: S['took']): boolean => a.held === b.held && a.got === b.got;

/** A take and a seize from `s` lead to the same `t`: the graph's one step is either. */
function either(s: S, t: S): boolean {
	return (
		t.minted > s.minted &&
		same_took(s.took, t.took) &&
		same_took(s.took, { held: s.cur !== 0, got: true })
	);
}

/** What the step from `s` to `t` is; a take and a seize the graph cannot tell apart go by `i`. */
function kind_of(s: S, t: S, i: number): Kind {
	if (t.asks > s.asks) return 'ask';
	if (t.aborted.length > s.aborted.length) return 'abort';
	if (owners_of(s).some((o) => s.tok[o] !== 0 && t.tok[o] === 0)) return 'free';
	if (t.minted > s.minted) {
		if (!same_took(s.took, t.took)) return 'take';
		if (either(s, t)) return i % 2 === 0 ? 'seize' : 'take';
		return 'seize';
	}
	return 'take_held';
}

function said_step(s: S, t: S, i: number): string {
	const kind = kind_of(s, t, i);
	const o = mover(s, t, kind);
	switch (kind) {
		case 'take':
			return s.cur === 0 && o === owners_of(s).at(-1)
				? `${o} takes it (acquire() of a free lock gives a token)`
				: `${o} takes it (take() gives a token)`;
		case 'take_held':
			return 'an owner takes it while it is held (take() gives null)';
		case 'seize':
			return `${o} seizes it`;
		case 'ask':
			return `${o} asks for it (acquire(), ticket ${t.asks})`;
		case 'abort':
			return `the signal of ${o}'s acquire aborts`;
		default:
			return t.cur !== s.cur
				? `${o} frees it${t.queue.length < s.queue.length ? ', and the next waiter gets it' : ''}`
				: `${o} frees it with a stale token, refused`;
	}
}

export const describe_step = (a: State, b: State): string => {
	const s = a as unknown as S;
	const t = b as unknown as S;
	if (!either(s, t)) return said_step(s, t, 0);
	return `${mover(s, t, 'seize')} takes or seizes it (the seize on an even step, the take on an odd one)`;
};

/** Walks `path` of `plan` on a lock of its own; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const states = path.map((i) => plan.states[i]! as unknown as S);
	const said = new Said();
	const timers = new Timers();
	said.install();
	timers.install();
	try {
		const l: Lock = lock();
		const asks = new Map<number, Ask>();
		const granted: number[] = [];
		const held_by = new Map<string, LockToken>();
		const given = new Set<LockToken>();
		const stands_for = new Map<number, LockToken>();
		const aborted_later = (ticket: number): boolean =>
			states.some((x) => x.aborted.includes(ticket));
		const fresh = (token: LockToken, what: string): string | null => {
			if (given.has(token)) return `${what} gave a token the code gave before`;
			given.add(token);
			return null;
		};
		const check = (t: S): string | null => {
			if (l.held !== (t.cur !== 0))
				return `held is ${l.held} in the code, ${t.cur !== 0} in the design`;
			for (const a of asks.values()) {
				const waits = t.queue.some((w) => w.ticket === a.ticket);
				if ((a.state === 'waiting') !== waits)
					return `ticket ${a.ticket} (${a.owner}) is ${a.state} in the code, ${waits ? '' : 'not '}waiting in the design`;
				if ((a.state === 'rejected') !== t.aborted.includes(a.ticket))
					return `ticket ${a.ticket} (${a.owner}) is ${a.state} in the code, ${t.aborted.includes(a.ticket) ? '' : 'not '}aborted in the design`;
				if (a.state === 'rejected' && a.rejected_with !== a.reason)
					return `ticket ${a.ticket} was rejected with something else than its signal's reason`;
				const listening = a.ac === null ? 0 : getEventListeners(a.ac.signal, 'abort').length;
				const want = a.ac !== null && a.state === 'waiting' ? 1 : 0;
				if (listening !== want)
					return `ticket ${a.ticket}'s signal has ${listening} abort listeners in the code, ${want} as it is ${a.state}`;
				if (a.state === 'got' && !a.handed) {
					a.handed = true;
					const d = fresh(a.token!, `the grant of ticket ${a.ticket}`);
					if (d !== null) return d;
					held_by.set(a.owner, a.token!);
				}
			}
			if (granted.join(',') !== t.granted.join(','))
				return `the code granted tickets [${granted.join(', ')}], the design [${t.granted.join(', ')}]`;
			for (const o of owners_of(t)) {
				const k = t.tok[o]!;
				const has = held_by.get(o);
				if ((has !== undefined) !== (k !== 0))
					return `${o} holds ${has === undefined ? 'no' : 'a'} token in the code, ${k === 0 ? 'none' : `token ${k}`} in the design`;
				if (has === undefined) continue;
				const stood = stands_for.get(k);
				if (stood === undefined) stands_for.set(k, has);
				else if (stood !== has)
					return `${o} holds another token in the code than the design's token ${k} stands for`;
			}
			if (timers.pending().length > 0) return `the code set ${timers.pending().length} timers`;
			if (said.lines.length > 0) return `the code said ${said.lines[0]!.text}`;
			return null;
		};
		const probe = async (t: S): Promise<string | null> => {
			if (l.held) {
				const r = l.take();
				if (r !== null) return 'take() while held gave a token';
			}
			const ac = new AbortController();
			const reason = { probe: true };
			ac.abort(reason);
			let out: unknown = 'waiting';
			l.acquire(ac.signal).then(
				() => (out = 'a token'),
				(e: unknown) => (out = e === reason ? 'rejected' : e)
			);
			const holder = t.cur === 0 ? undefined : stands_for.get(t.cur);
			for (const token of given)
				if (token !== holder && l.free(token))
					return 'a free of a token that does not hold the lock was not refused';
			await settle();
			if (out !== 'rejected')
				return `an acquire whose signal already aborted gave ${String(out)}, not its reason`;
			if (getEventListeners(ac.signal, 'abort').length !== 0)
				return 'an acquire whose signal already aborted left an abort listener';
			return check(t);
		};
		const acquire_free = async (): Promise<LockToken | null | string> => {
			const ac = new AbortController();
			const out: { token: LockToken | null; other: unknown } = { token: null, other: null };
			l.acquire(ac.signal).then(
				(token) => (out.token = token),
				(e: unknown) => (out.other = e)
			);
			await settle();
			if (out.other !== null) return `acquire() of a free lock rejected with ${String(out.other)}`;
			if (getEventListeners(ac.signal, 'abort').length !== 0)
				return 'acquire() of a free lock left an abort listener';
			return out.token;
		};
		await settle();
		const start = check(states[0]!) ?? (await probe(states[0]!));
		if (start !== null) return `as it starts: ${start}`;
		for (let i = 1; i < states.length; i++) {
			const s = states[i - 1]!;
			const t = states[i]!;
			const at = `step ${i} (${said_step(s, t, i)})`;
			const kind = kind_of(s, t, i);
			const o = mover(s, t, kind);
			switch (kind) {
				case 'take':
				case 'take_held': {
					const was = l.held;
					const by_acquire = kind === 'take' && s.cur === 0 && o === owners_of(s).at(-1);
					const r = by_acquire ? await acquire_free() : l.take();
					if (typeof r === 'string') return `${at}: ${r}`;
					if (was !== t.took.held || (r !== null) !== t.took.got)
						return `${at}: take() ${r === null ? 'gave null' : 'gave a token'} while ${was ? '' : 'not '}held in the code, ${t.took.got ? 'a token' : 'null'} while ${t.took.held ? '' : 'not '}held in the design`;
					if (r !== null) {
						const d = fresh(r, 'take()');
						if (d !== null) return `${at}: ${d}`;
						if (kind === 'take') held_by.set(o, r);
					}
					break;
				}
				case 'seize': {
					const r = l.seize();
					const d = fresh(r, 'seize()');
					if (d !== null) return `${at}: ${d}`;
					held_by.set(o, r);
					break;
				}
				case 'ask': {
					const ticket = t.asks;
					const ac = aborted_later(ticket) || ticket % 2 === 1 ? new AbortController() : null;
					const a: Ask = {
						owner: o,
						ticket,
						ac,
						reason: { ticket },
						state: 'waiting',
						token: null,
						rejected_with: undefined,
						handed: false
					};
					asks.set(ticket, a);
					l.acquire(ac?.signal).then(
						(token) => {
							a.state = 'got';
							a.token = token;
							granted.push(ticket);
						},
						(e: unknown) => {
							a.state = 'rejected';
							a.rejected_with = e;
						}
					);
					break;
				}
				case 'abort': {
					const ticket = t.aborted.find((x) => !s.aborted.includes(x))!;
					const a = asks.get(ticket)!;
					if (a.ac === null) return `${at}: the rig gave ticket ${ticket} no signal to abort`;
					a.ac.abort(a.reason);
					break;
				}
				default: {
					const token = held_by.get(o)!;
					held_by.delete(o);
					const r = l.free(token);
					const want = t.cur !== s.cur;
					if (r !== want) return `${at}: free() answered ${r} in the code, ${want} in the design`;
				}
			}
			await settle();
			const d = check(t) ?? (await probe(t));
			if (d !== null) return `${at}: ${d}`;
		}
		return null;
	} catch (error) {
		return `a step threw: ${error instanceof Error ? error.stack : String(error)}`;
	} finally {
		timers.uninstall();
		said.uninstall();
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	return walk_all(NAME, plan, (path) => walk(plan, path), describe_step, stop_at_first);
}
