/**
 * THE CACHE RIGS (internal/notes/FORMAL.md, "Rigs"): a real `cache()` driven along every step of
 * the design Cache, and another along every step of CacheNotices (internal/formal/designs/).
 *
 * Cache walks what a cache holds and lets go: `set(key, value, { stamp, keep })` with a `world`,
 * `get`, `peek`, `delete`, `clear`, the owner's `close()`, a value's age running out on the rig's
 * clock (`clock.mono`) and the age timer (the realm's timers are the rig's, `Timers`, fired on the
 * design's step), with `pinned` read from the value. Each value weighs 1. A value's `keep` is read
 * ahead from the walk: the first step after its set where the design puts it past its age is at a
 * time of the rig's clock that set gives it (10 s a step of age, so a sweep is never held back by
 * the one-a-second rule); a value the walk never puts past its age is kept for ever. Beside it, an
 * `lru()` takes the same calls for as long as the walk sets no value with a stamp past 0, puts none
 * past its age, lets go for size only the least recently used and has no set refused (a pinned
 * value held changed nothing): what `lru()` is, `cache()` with only `max`. What it holds is compared too. After each step it compares the notices the step gave (key, value, why, in
 * order), what `set` answered, what `get` gave, `entries()` (the values not past their age, least
 * recently used first), `size` (every value held, past its age or not), and `peek` and `has` of
 * every key, with the design's. A second cache with no `onEvict` takes the same calls, and what it
 * answers, gives and holds is compared the same way.
 *
 * CacheNotices walks the notices as app code: `onEvict` is the rig's, and inside each call it takes
 * the app's steps the design takes there (a set of a new value, the same value set again, a delete,
 * a clear, the owner's close), then returns or throws. A call into the code runs to its end, so the
 * rig reads ahead from the walk, as the Stage rig does. Once each of its own calls returned it
 * compares every notice heard (key, value, why, in order), `entries()`, `size`, `has` of every
 * key, and how many times `machine_evict_failed` was said, with the design's. As each notice starts
 * it compares `entries()`, `size` and `has` of the notice's key with what the design holds then:
 * the value has left before it is heard.
 *
 * A step of a design that changes no state is never a step of a walk, so neither is driven by the
 * walk. Cache's `peek` is still taken: `check()` peeks every key after each step. CacheNotices'
 * set of the newest value again (it stays, and is already the most recently used) is driven by the
 * rig after each of its own calls, and compared as one.
 *
 * Neither walks `weigh`, a `keep` function or one of 0, a `get` of a value past its age (a `peek`
 * of one is walked), the same value set again with an age (its age starting over),
 * `[Symbol.dispose]`, or a refused `max`.
 */
import { cache, lru, scope, world, type Cache, type EvictWhy, type Lru } from '../src/index.ts';
import { clock } from '../src/ports.ts';
import { Said, Timers, walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

/** The rig's clock between two steps of age, in ms. */
const AGE_STEP = 10_000;

type Val = { readonly id: number; readonly pin: boolean };
type Note = { v: number; why: string };
type Made = { k: number; st: number; pin: boolean };
type C = {
	made: Made[];
	held: { v: number; aged: boolean }[];
	uses: number[];
	last: Note[];
	ended: boolean;
	ans: string;
};
type N = {
	made: number[];
	held: number[];
	due: Note[];
	note: Note;
	fn: string;
	went: Note[];
	heard: Note[];
	threw: number;
	said: number;
	ended: boolean;
};
type Sized = Plan & { sizes: Readonly<Record<string, string>> };

type CKind =
	| { kind: 'set'; k: number; st: number }
	| { kind: 'end' }
	| { kind: 'sweep' }
	| { kind: 'delete'; k: number }
	| { kind: 'clear' }
	| { kind: 'ages'; k: number }
	| { kind: 'get'; k: number }
	| { kind: 'peek'; k: number };

const keys_of = (sizes: Readonly<Record<string, string>>): number[] =>
	(sizes.Keys!.match(/\d+/g) ?? []).map(Number);

function cache_step(s: C, t: C): CKind {
	if (t.made.length > s.made.length) {
		const m = t.made.at(-1)!;
		return { kind: 'set', k: m.k, st: m.st };
	}
	if (!s.ended && t.ended) return { kind: 'end' };
	if (t.last.length > 0 && t.last !== s.last && JSON.stringify(t.last) !== JSON.stringify(s.last)) {
		if (t.last.every((n) => n.why === 'age')) return { kind: 'sweep' };
		if (t.last.length === 1) return { kind: 'delete', k: t.made[t.last[0]!.v - 1]!.k };
		return { kind: 'clear' };
	}
	const aged = t.held.find((e, i) => e.aged && s.held[i]?.v === e.v && !s.held[i]!.aged);
	if (aged !== undefined && t.held.length === s.held.length)
		return { kind: 'ages', k: t.made[aged.v - 1]!.k };
	if (t.ans === 'got') {
		const k = t.uses.at(-1)!;
		if (s.ans !== 'got' || JSON.stringify(s.uses) !== JSON.stringify(t.uses))
			return { kind: 'get', k };
	}
	return { kind: 'peek', k: t.made[t.held.at(-1)!.v - 1]!.k };
}

function cache_said(step: CKind): string {
	switch (step.kind) {
		case 'set':
			return `set(${step.k}, { stamp: ${step.st} })`;
		case 'end':
			return 'the owner ends';
		case 'sweep':
			return 'the age timer fires';
		case 'clear':
			return 'clear()';
		case 'ages':
			return `the value of ${step.k} is past its age`;
		default:
			return `${step.kind}(${step.k})`;
	}
}

/** Walks `path` of a Cache plan on a cache of its own; what differed, or null. */
function walk_cache(plan: Sized, path: number[]): string | null {
	const states = path.map((i) => plan.states[i]! as unknown as C);
	const keys = keys_of(plan.sizes);
	const steps = states.slice(1).map((t, i) => cache_step(states[i]!, t));
	const age_at = new Map<number, number>();
	let ages = 0;
	steps.forEach((st, i) => {
		if (st.kind === 'ages') age_at.set(i + 1, ++ages * AGE_STEP);
	});
	/** When the value set at step `i` is put past its age, on the rig's clock (Infinity: never). */
	const until = (i: number, v: number): number => {
		for (let j = i + 1; j < states.length; j++) {
			const e = states[j]!.held.find((x) => x.v === v);
			if (e === undefined) return Infinity;
			if (e.aged) return age_at.get(j) ?? Infinity;
		}
		return Infinity;
	};
	let now = 0;
	const clocks = clock as { mono: () => number };
	const mono = clocks.mono;
	clocks.mono = () => now;
	const timers = new Timers(() => now);
	timers.install();
	try {
		const owner = scope();
		const w = world();
		const heard: string[] = [];
		const c: Cache<number, Val> = cache<number, Val>({
			max: Number(plan.sizes.Max),
			owner,
			world: w,
			pinned: (v) => v.pin,
			onEvict: (k, v, why: EvictWhy) => heard.push(`${k}:${v.id}:${why}`)
		});
		const q: Cache<number, Val> = cache<number, Val>({
			max: Number(plan.sizes.Max),
			owner,
			world: w,
			pinned: (v) => v.pin
		});
		const l: Lru<number, Val> = lru<number, Val>({ max: Number(plan.sizes.Max) });
		let lru_on = true;
		const vals = new Map<number, Val>();
		const note_of = (t: C, n: Note) => `${t.made[n.v - 1]!.k}:${n.v}:${n.why}`;
		const check_one = (t: C, x: Cache<number, Val>, which: string): string | null => {
			const live = t.held.filter((e) => !e.aged).map((e) => `${t.made[e.v - 1]!.k}:${e.v}`);
			const got = x.entries().map(([k, v]) => `${k}:${v.id}`);
			if (got.join(', ') !== live.join(', '))
				return `${which}entries() is [${got.join(', ')}] in the code, [${live.join(', ')}] in the design`;
			if (x.size !== t.held.length)
				return `${which}size is ${x.size} in the code, ${t.held.length} in the design`;
			for (const k of keys) {
				const e = t.held.find((y) => !y.aged && t.made[y.v - 1]!.k === k);
				const want = e?.v;
				if (x.peek(k)?.id !== want)
					return `${which}peek(${k}) is ${x.peek(k)?.id} in the code, ${want} in the design`;
				if (x.has(k) !== (want !== undefined))
					return `${which}has(${k}) is ${x.has(k)} in the code, ${want !== undefined} in the design`;
			}
			return null;
		};
		const check = (t: C): string | null => {
			const d = check_one(t, c, '') ?? check_one(t, q, 'with no onEvict, ');
			if (d !== null) return d;
			if (lru_on) {
				const live = t.held.filter((e) => !e.aged).map((e) => `${t.made[e.v - 1]!.k}:${e.v}`);
				const in_lru = l.entries().map(([k, v]) => `${k}:${v.id}`);
				if (in_lru.join(', ') !== live.join(', '))
					return `lru() holds [${in_lru.join(', ')}] in the code, [${live.join(', ')}] in the design`;
			}
			return null;
		};
		const start = check(states[0]!);
		if (start !== null) return `as it starts: ${start}`;
		for (let i = 1; i < states.length; i++) {
			const s = states[i - 1]!;
			const t = states[i]!;
			const step = steps[i - 1]!;
			const at = `step ${i} (${cache_said(step)})`;
			heard.length = 0;
			switch (step.kind) {
				case 'set': {
					const id = t.made.length;
					const m = t.made[id - 1]!;
					const v: Val = { id, pin: m.pin };
					vals.set(id, v);
					const u = until(i, id);
					const kept = c.set(step.k, v, {
						stamp: step.st,
						...(u === Infinity ? {} : { keep: u - now })
					});
					const sized = t.last.filter((n) => n.why === 'size').map((n) => n.v);
					const least = s.held
						.filter((e) => s.made[e.v - 1]!.k !== step.k)
						.slice(0, sized.length)
						.map((e) => e.v);
					// (a set refused, since only pinned values could make room: `lru()` pins nothing.
					// After the end both refuse, so the disposed `lru()` is still compared)
					if (step.st > 0 || (t.ans !== 'true' && !s.ended) || sized.join() !== least.join())
						lru_on = false;
					if (lru_on) l.set(step.k, v);
					if (String(kept) !== t.ans)
						return `${at}: set answered ${kept} in the code, ${t.ans} in the design`;
					const kept_q = q.set(step.k, v, {
						stamp: step.st,
						...(u === Infinity ? {} : { keep: u - now })
					});
					if (String(kept_q) !== t.ans)
						return `${at}: with no onEvict, set answered ${kept_q} in the code, ${t.ans} in the design`;
					break;
				}
				case 'end':
					owner.close();
					if (lru_on) l[Symbol.dispose]();
					break;
				case 'sweep':
					if (timers.fire_due(now) === 0) return `${at}: no timer of the code is due by then`;
					break;
				case 'delete':
					c.delete(step.k);
					q.delete(step.k);
					if (lru_on) l.delete(step.k);
					break;
				case 'clear':
					c.clear();
					q.clear();
					if (lru_on) l.clear();
					break;
				case 'ages':
					now = age_at.get(i)!;
					lru_on = false;
					break;
				case 'get': {
					const want = s.held.find((x) => !x.aged && s.made[x.v - 1]!.k === step.k)?.v;
					const got = c.get(step.k)?.id;
					const got_q = q.get(step.k)?.id;
					if (lru_on) l.get(step.k);
					if (got !== want) return `${at}: get gave ${got} in the code, ${want} in the design`;
					if (got_q !== want)
						return `${at}: with no onEvict, get gave ${got_q} in the code, ${want} in the design`;
					break;
				}
				default:
					c.peek(step.k);
					q.peek(step.k);
			}
			const want = t.last.map((n) => note_of(t, n));
			if (step.kind !== 'peek' && step.kind !== 'ages' && heard.join(', ') !== want.join(', '))
				return `${at}: the code noticed [${heard.join(', ')}], the design [${want.join(', ')}]`;
			if ((step.kind === 'peek' || step.kind === 'ages') && heard.length > 0)
				return `${at}: the code noticed [${heard.join(', ')}], the design nothing`;
			const d = check(t);
			if (d !== null) return `${at}: ${d}`;
		}
		return null;
	} catch (error) {
		return `a step threw: ${error instanceof Error ? error.stack : String(error)}`;
	} finally {
		timers.uninstall();
		clocks.mono = mono;
	}
}

type NKind =
	| { kind: 'notice' }
	| { kind: 'returns' }
	| { kind: 'throws' }
	| { kind: 'tell_ends' }
	| { kind: 'set'; k: number }
	| { kind: 'again'; k: number }
	| { kind: 'end' }
	| { kind: 'delete'; k: number }
	| { kind: 'clear' };

function notice_step(s: N, t: N): NKind {
	if (t.heard.length > s.heard.length) return { kind: 'notice' };
	if (s.note.v !== 0 && t.note.v === 0) return { kind: t.threw > s.threw ? 'throws' : 'returns' };
	if (t.made.length > s.made.length) return { kind: 'set', k: t.made.at(-1)! };
	if (!s.ended && t.ended) return { kind: 'end' };
	if (t.went.length > s.went.length) {
		const gone = t.went.slice(s.went.length);
		if (gone.length === 1) return { kind: 'delete', k: t.made[gone[0]!.v - 1]! };
		return { kind: 'clear' };
	}
	if (JSON.stringify(t.held) !== JSON.stringify(s.held))
		return { kind: 'again', k: t.made[t.held.at(-1)! - 1]! };
	if (t.due.length > s.due.length) return { kind: 'again', k: t.made[t.due.at(-1)!.v - 1]! };
	return { kind: 'tell_ends' };
}

function notice_said(step: NKind, t: N): string {
	switch (step.kind) {
		case 'notice': {
			const n = t.heard.at(-1)!;
			return `the notice of ${t.made[n.v - 1]}:${n.v} (${n.why}) is told`;
		}
		case 'returns':
			return 'the notice returns';
		case 'throws':
			return 'the notice throws';
		case 'tell_ends':
			return 'the call that told the notices returns';
		case 'set':
			return `set(${step.k}) of a new value`;
		case 'again':
			return `set(${step.k}) of the value it holds`;
		case 'end':
			return 'the owner ends';
		case 'clear':
			return 'clear()';
		default:
			return `delete(${step.k})`;
	}
}

class NoticeThrew extends Error {
	constructor() {
		super('formal rig: a notice throws');
	}
}

/** Walks `path` of a CacheNotices plan on a cache of its own; what differed, or null. */
function walk_notices(plan: Sized, path: number[], said: Said): string | null {
	const states = path.map((i) => plan.states[i]! as unknown as N);
	const keys = keys_of(plan.sizes);
	let k = 1;
	let differed: string | null = null;
	const kind = (): NKind | null =>
		k < states.length ? notice_step(states[k - 1]!, states[k]!) : null;
	const where = () =>
		k < states.length
			? notice_said(notice_step(states[k - 1]!, states[k]!), states[k]!)
			: 'the walk’s end';
	const differ = (d: string) => {
		differed ??= `step ${k} (${where()}): ${d}`;
	};
	const pass_silent = () => {
		for (let at = kind(); at !== null && at.kind === 'tell_ends'; at = kind()) k++;
	};
	const said_before = said.with('machine_evict_failed').length;
	const owner = scope();
	const vals = new Map<number, Val>();
	const heard: string[] = [];
	const APP = new Set(['set', 'again', 'end', 'delete', 'clear']);
	/** Takes the app's step `step` of the design (`k` already past it). */
	const act = (step: NKind, t: N): void => {
		switch (step.kind) {
			case 'set': {
				const v: Val = { id: t.made.length, pin: false };
				vals.set(v.id, v);
				c.set(step.k, v);
				break;
			}
			case 'again': {
				const held = c.peek(step.k);
				if (held === undefined) return differ(`the code holds nothing under ${step.k}`);
				c.set(step.k, held);
				break;
			}
			case 'end':
				owner.close();
				break;
			case 'delete':
				c.delete(step.k);
				break;
			case 'clear':
				c.clear();
		}
	};
	const c: Cache<number, Val> = cache<number, Val>({
		max: Number(plan.sizes.Max),
		owner,
		onEvict: (key, v, why) => {
			heard.push(`${key}:${v.id}:${why}`);
			if (differed !== null) return;
			pass_silent();
			if (kind()?.kind !== 'notice')
				return differ(`the code tells ${key}:${v.id} (${why}), the design does not`);
			const n = states[k]!.heard.at(-1)!;
			const want = `${states[k]!.made[n.v - 1]}:${n.v}:${n.why}`;
			if (want !== `${key}:${v.id}:${why}`)
				return differ(`the code tells ${key}:${v.id} (${why}), the design ${want}`);
			const left = held_differs(states[k]!, key);
			if (left !== null) return differ(`as the notice of ${key}:${v.id} starts, ${left}`);
			k++;
			for (let at = kind(); at !== null && APP.has(at.kind); at = kind()) {
				const t = states[k]!;
				k++;
				act(at, t);
				if (differed !== null) return;
			}
			pass_silent();
			const end = kind();
			if (end?.kind === 'returns') {
				k++;
				return;
			}
			if (end?.kind === 'throws') {
				k++;
				throw new NoticeThrew();
			}
			differ('the notice ends where the design goes on inside it');
		}
	});
	/** What the code holds differing from the design's `t.held` (`key`'s `has` too), or null. */
	const held_differs = (t: N, key: number): string | null => {
		const live = t.held.map((v) => `${t.made[v - 1]}:${v}`);
		const got = c.entries().map(([kk, v]) => `${kk}:${v.id}`);
		if (got.join(', ') !== live.join(', '))
			return `entries() is [${got.join(', ')}] in the code, [${live.join(', ')}] in the design`;
		if (c.size !== t.held.length)
			return `size is ${c.size} in the code, ${t.held.length} in the design`;
		const has = t.held.some((v) => t.made[v - 1] === key);
		if (c.has(key) !== has) return `has(${key}) is ${c.has(key)} in the code, ${has} in the design`;
		return null;
	};
	const compare = (where_: string): string | null => {
		const t = states[k - 1]!;
		if (t.fn !== 'none') return `${where_}: the code returned where the design still tells`;
		const want = t.heard.map((n) => `${t.made[n.v - 1]}:${n.v}:${n.why}`);
		if (heard.join(', ') !== want.join(', '))
			return `${where_}: the code noticed [${heard.join(', ')}], the design [${want.join(', ')}]`;
		for (const key of keys) {
			const d = held_differs(t, key);
			if (d !== null) return `${where_}: ${d}`;
		}
		const told = said.with('machine_evict_failed').length - said_before;
		if (told !== t.said)
			return `${where_}: machine_evict_failed said ${told} times in the code, ${t.said} in the design`;
		return null;
	};
	const start = compare('as it starts');
	if (start !== null) return start;
	while (k < states.length) {
		const at = kind()!;
		const from = k;
		const what = where();
		if (!APP.has(at.kind))
			return `step ${from} (${what}): the app acts where the design is not quiet`;
		const t = states[k]!;
		k++;
		act(at, t);
		if (differed !== null) return differed;
		pass_silent();
		const d = compare(`steps ${from} to ${k - 1} (${what})`);
		if (d !== null) return d;
		const t_at = states[k - 1]!;
		const newest = t_at.held.at(-1);
		if (newest !== undefined) {
			const key = t_at.made[newest - 1]!;
			c.set(key, c.peek(key)!);
			const again = compare(`set(${key}) of the newest value it holds, after step ${k - 1}`);
			if (again !== null) return again;
		}
	}
	return null;
}

const describe = (name: string) => (a: State, b: State) =>
	name === 'CacheNotices'
		? notice_said(notice_step(a as unknown as N, b as unknown as N), b as unknown as N)
		: cache_said(cache_step(a as unknown as C, b as unknown as C));

/** Walks every one of `plan`'s walks of the design `name`; what differed, each with its walk. */
export async function walks(name: string, plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const said = new Said();
	said.install();
	try {
		return await walk_all(
			name,
			plan,
			(path) =>
				name === 'CacheNotices'
					? walk_notices(plan as Sized, path, said)
					: walk_cache(plan as Sized, path),
			describe(name),
			stop_at_first
		);
	} finally {
		said.uninstall();
	}
}
