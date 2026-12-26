/**
 * THE VARY TREE RIG (internal/notes/FORMAL.md, "Rigs"): the real vary store
 * (packages/core/src/server/vary-store.ts, its commit's body in vary-commit.ts and its plan in
 * vary-plan.ts) driven along every step of the design VaryTree
 * (internal/formal/designs/VaryTree.tla), compared with the design after each step.
 *
 * The rig owns everything around the store. Two stores share its one backend and its `meta`: the
 * first takes the requests and evicts, the second (the design's second process) evicts only. Each
 * reads its own clock: the first's runs one tick ahead of the second's (a tick is `TICK` ms). The
 * backend answers each call at the design's step: a read of the root key (and every `meta` read)
 * answers in the step that sends it, and on a backend whose reads lag it misses a stored entry
 * when the design's walk did; a read of a leaf is held until the design lands it (what it landed
 * on is kept) and answers it; a put is held until the design lands it, fails it or loses it,
 * compared as it lands on an atomic backend and as it is sent on one without (`nocas`). The app's
 * evict's mark write and its backend evict are held until the design's evict takes those steps,
 * and its `evicted` hook (the edge's purge) until the design's last one; a commit's evicts again,
 * and every mark's "done" write, answer in the step that sends them, as the design takes them.
 *
 * Requests are the rig's: each has a scope that owns its render (its visitor leaving closes it),
 * and the owner of the vary `f` recomputes the request's value (none for a first visit to a sticky
 * assignment). Timers are the rig's (`setTimeout`): a commit's task timeout and its ticket's twice
 * bound fire at the design's step. The store's rules-tier holds keep a joiner from hearing its
 * flight, a visitor at the cap from hearing a render end, and a commit from going on past its
 * puts, its end or its wait for its puts, until the design takes that step.
 *
 * After each step it compares, as the design has them: the backend's entries (kind, writer, value,
 * read, written, expires, build, and the options the backend got: a leaf under a value carries
 * `og.v.<h>` of `f` in its tags, and its `ttl` and `expires` agree), the edge's copy, the evicts
 * running (the first process's in its store; the second's by its mark), each key's flight and
 * count of running renders, each request's ticket state, whether it is still waiting on the
 * store, what it was answered (a stored copy, whether of its own value, or its own render), and
 * whether `vary_commit_unproved` was said for its commit.
 */
import { vi } from 'vitest';
import { scope, STALE, type Scope } from '@ogygia/machine';
import { vary_key, vary_tag } from '../src/server/vary-key.ts';
import {
	COMMIT_TIMEOUT_MS,
	ticket_headers_left,
	vary_stores,
	type CoreVaryStore
} from '../src/server/vary-store.ts';
import type {
	EvictSel,
	Got,
	PutOptions,
	Resource,
	Ticket,
	VaryBackend,
	VaryEntry,
	Walk
} from '../src/plugin/vary.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan, told_in_part } =
	await import('../../../internal/formal/src/rigs.ts');
/** A plan as the browser rigs' worker gets it: read from its disk cache when the formal area is
 *  unchanged, drawn and kept there when not. */
export const { plan_for } = await import('../../../internal/formal/src/rig-worker.ts');

export const NAME = 'VaryTree';
/** One tick of the design, in ms. */
const TICK = 1000;
const RES: Resource = { kind: 'page', id: '/rig', host: 'h' };
const KEYS = ['root', 'a', 'b'] as const;
type K = (typeof KEYS)[number];
const WALK: Record<K, Walk> = { root: [], a: [['f', 'a']], b: [['f', 'b']] };
const KEY_OF: Record<K, string> = {
	root: vary_key(RES, WALK.root),
	a: vary_key(RES, WALK.a),
	b: vary_key(RES, WALK.b)
};
const F_TAG = vary_tag('f');
const K_OF = new Map<string, K>(KEYS.map((k) => [KEY_OF[k], k]));

type MEntry = {
	k: string;
	v: string;
	b: number;
	rd: number;
	wr: number;
	ex: number;
	tag: boolean;
	w: number;
};
type MReq = {
	ph: string;
	vec: string;
	w: string;
	snap: MEntry;
	on: number;
	via: string;
	gok: boolean;
	tk: string;
	fly: boolean;
	hl: boolean;
	rds: string;
	bp: string;
	res: string;
	cp: string;
	task: boolean;
	pn: string;
	pl: string;
	said: boolean;
	plk: string;
	plf: MEntry;
};
type State = {
	mode: string;
	streamed: boolean;
	now: number;
	build: number;
	be: Record<K, MEntry>;
	cnt: Record<K, number>;
	ev: string;
	evp: number;
	evk: string;
	evr: boolean;
	edge: MEntry;
	q: MReq[];
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

type Stored = { entry: VaryEntry<string>; o: PutOptions };

/** A timer of the rig's (`setTimeout` while the walks run). */
type Timer = { fn: () => void; ms: number; cleared: boolean };

class Timers {
	readonly set: Timer[] = [];
	#saved: Record<string, unknown> | null = null;
	install(): void {
		const g = globalThis as unknown as Record<string, unknown>;
		this.#saved = { setTimeout: g.setTimeout, clearTimeout: g.clearTimeout };
		g.setTimeout = (fn: () => void, ms?: number) => {
			const t: Timer = { fn, ms: Number(ms ?? 0) || 0, cleared: false };
			this.set.push(t);
			return t;
		};
		g.clearTimeout = (t: unknown) => {
			if (t !== null && typeof t === 'object') (t as Timer).cleared = true;
		};
	}
	uninstall(): void {
		if (this.#saved !== null) Object.assign(globalThis, this.#saved);
		this.#saved = null;
		this.set.length = 0;
	}
	fire(t: Timer | null): void {
		if (t === null) throw new Error('no such timer was set');
		if (t.cleared) throw new Error('a timer fired after it was cleared');
		t.cleared = true;
		t.fn();
	}
}

const TIMERS = new Timers();
/** What the code said in the step running now. */
const WARNED: string[] = [];

const flush = async (): Promise<void> => {
	for (let i = 0; i < 12; i++) await new Promise<void>((r) => setImmediate(r));
};

/** What a step is, for the backend: the app's evict's steps hold its calls; a commit's run whole. */
type Phase = 'app' | 'walk' | 'commit';

type BackendSel = Parameters<VaryBackend<string>['evict']>[0];

type Held =
	| {
			kind: 'leaf';
			r: number;
			key: string;
			landed: boolean;
			snap: VaryEntry<string> | null;
			answer: (e: VaryEntry<string> | null) => void;
	  }
	| {
			kind: 'put';
			r: number;
			key: string;
			entry: VaryEntry<string>;
			o: PutOptions;
			done: (v: boolean) => void;
			fail: (e: unknown) => void;
	  }
	| { kind: 'mark'; key: string; value: string; answer: (v: boolean) => void }
	| { kind: 'evict'; sel: BackendSel; answer: (ids: readonly string[]) => void }
	| { kind: 'hook'; sel: EvictSel; answer: () => void };

/** One request of the rig's. */
type Req = {
	readonly vec: string;
	readonly request: Request;
	readonly owner: Scope;
	readonly leave: AbortController;
	got: Got<string> | typeof STALE | null;
	ticket: Ticket<string> | null;
	/** What its render read: f, or no keyed vary. */
	rd: string;
	served: { via: 'hit' | 'own'; value: string | null } | null;
	entry: PromiseWithResolvers<string | null> | null;
	task: Timer | null;
	bound: Timer | null;
	said: number;
};

const own_of = (vec: string): string => (vec === 'u' ? 'a' : vec);

class Rig {
	readonly mode: string;
	readonly nocas: boolean;
	now = 0;
	build = 1;
	phase: Phase = 'walk';
	/** The request whose step runs, and whether its reads of the root miss on a lagging backend. */
	r = 0;
	miss = false;
	readonly entries = new Map<string, Stored>();
	readonly metas = new Map<string, string>();
	held: Held[] = [];
	edge: Stored | null = null;
	readonly reqs = new Map<number, Req>();
	readonly by_request = new Map<Request, number>();
	readonly holds: { at: string; who: unknown; go: () => void }[] = [];
	/** The holds the running step lets go (for a request or a ticket), as they come. */
	allow: { who: unknown; at: readonly string[] } | null = null;
	readonly s1: CoreVaryStore<string>;
	readonly s2: CoreVaryStore<string>;
	readonly scopes: Scope[] = [];

	readonly ttl: number;

	constructor(mode: string, cap: number, ttl: number) {
		this.mode = mode;
		this.ttl = ttl;
		this.nocas = mode === 'nocas';
		const backend = this.#backend();
		const make = (ahead: number) => {
			const owner_scope = scope();
			this.scopes.push(owner_scope);
			const stores = vary_stores({
				owner: (name) =>
					name === 'f'
						? {
								prefix: 'f',
								recompute: (request: Request) => {
									const vec = this.reqs.get(this.by_request.get(request)!)!.vec;
									return vec === 'u' ? undefined : vec;
								}
							}
						: undefined,
				build: () => String(this.build),
				now: () => (this.now + ahead) * TICK,
				cap,
				owner_scope,
				wait_until: () => null,
				hold: (at, who) => this.#hold(at, who)
			});
			return stores.open<string>({
				name: 'rig',
				backend,
				ttl: () => ttl * TICK,
				evicted: (sel) => this.#hook(sel)
			});
		};
		this.s1 = make(1);
		this.s2 = make(0);
	}

	#hold(at: string, who: unknown): Promise<void> | null {
		const a = this.allow;
		if (a !== null && a.who === who && a.at.includes(at)) return null;
		return new Promise<void>((go) => this.holds.push({ at, who, go }));
	}

	/** Lets go the holds `who` waits at among `at`, and those it reaches while the step runs. */
	release(who: unknown, at: readonly string[]): void {
		this.allow = { who, at };
		for (const h of this.holds.slice())
			if (h.who === who && at.includes(h.at)) {
				this.holds.splice(this.holds.indexOf(h), 1);
				h.go();
			}
	}

	/** `ifOlderThan`: no entry, another build's, or one written before the put's render began. */
	older(e: VaryEntry<string> | undefined, o: PutOptions): boolean {
		return (
			o.ifOlderThan === undefined ||
			e === undefined ||
			e.build !== String(this.build) ||
			e.written < o.ifOlderThan
		);
	}

	evict_now(sel: BackendSel): string[] {
		const ids = new Set<string>();
		for (const [key, s] of this.entries) {
			const hit =
				'ids' in sel
					? sel.ids.includes(s.o.id)
					: 'idPrefix' in sel
						? s.o.id.startsWith(sel.idPrefix)
						: sel.tags.some((t) => s.o.tags.includes(t));
			if (hit) {
				this.entries.delete(key);
				ids.add(s.o.id);
			}
		}
		return [...ids];
	}

	purge(sel: EvictSel): void {
		if (this.edge === null) return;
		if (!('varies' in sel) || this.edge.o.tags.includes(F_TAG)) this.edge = null;
	}

	#backend(): VaryBackend<string> {
		const lag = this.mode === 'lag';
		return {
			caps: {
				ttl: 'on-read',
				atomicCompare: !this.nocas,
				consistency: lag ? 'eventual' : 'strong',
				lagMs: lag ? TICK : 0,
				maxValueBytes: 1 << 20,
				shared: this.mode === 'shared'
			},
			meta: {
				get: async (key) => this.metas.get(key) ?? null,
				put: (key, value) => {
					if (this.phase === 'app' && value.startsWith('r.'))
						return new Promise<boolean>((answer) =>
							this.held.push({ kind: 'mark', key, value, answer })
						);
					this.metas.set(key, value);
					return Promise.resolve(true);
				},
				delete: async (key) => this.metas.delete(key)
			},
			get: (key) => {
				if (key === KEY_OF.root) {
					const e = this.entries.get(key)?.entry ?? null;
					return Promise.resolve(this.miss ? null : e);
				}
				if (this.phase === 'commit') return Promise.resolve(this.entries.get(key)?.entry ?? null);
				return new Promise((answer) =>
					this.held.push({ kind: 'leaf', r: this.r, key, landed: false, snap: null, answer })
				);
			},
			put: (key, entry, o) => {
				if (this.nocas && !this.older(this.entries.get(key)?.entry, o))
					return Promise.resolve(false);
				return new Promise<boolean>((done, fail) =>
					this.held.push({ kind: 'put', r: this.r, key, entry, o, done, fail })
				);
			},
			evict: (sel) => {
				if (this.phase === 'app')
					return new Promise((answer) => this.held.push({ kind: 'evict', sel, answer }));
				return Promise.resolve(this.evict_now(sel));
			}
		};
	}

	#hook(sel: EvictSel): Promise<void> {
		if (this.phase === 'app')
			return new Promise<void>((answer) => this.held.push({ kind: 'hook', sel, answer }));
		this.purge(sel);
		return Promise.resolve();
	}

	take<H extends Held['kind']>(
		kind: H,
		test: (h: Extract<Held, { kind: H }>) => boolean = () => true
	): Extract<Held, { kind: H }> {
		const i = this.held.findIndex((h) => h.kind === kind && test(h as Extract<Held, { kind: H }>));
		if (i < 0) throw new Error(`the code has no ${kind} call out for this step`);
		return this.held.splice(i, 1)[0] as Extract<Held, { kind: H }>;
	}

	/** Request r comes, with its value of f. */
	ask(r: number, vec: string): void {
		const owner = scope();
		this.scopes.push(owner);
		const request = new Request(`http://h/rig?r=${r}`);
		const req: Req = {
			vec,
			request,
			owner,
			leave: new AbortController(),
			got: null,
			ticket: null,
			rd: '-',
			served: null,
			entry: null,
			task: null,
			bound: null,
			said: 0
		};
		this.reqs.set(r, req);
		this.by_request.set(request, r);
		void this.s1.get_in(RES, request, req.leave.signal, owner).then((got) => {
			req.got = got;
			if (got === STALE) return;
			if ('hit' in got) req.served = { via: 'hit', value: got.hit };
			else if ('open' in got) req.ticket = got.open;
			else req.ticket = got.alone;
		});
	}

	/** Runs one step: `fn` in `phase`, for request `r`, then everything it sets going. */
	async step(phase: Phase, r: number, miss: boolean, fn: () => void): Promise<void> {
		this.phase = phase;
		this.r = r;
		this.miss = miss;
		this.allow = null;
		WARNED.length = 0;
		const before = TIMERS.set.length;
		try {
			fn();
			await flush();
		} finally {
			this.phase = 'walk';
			this.miss = false;
			this.allow = null;
		}
		const req = this.reqs.get(r);
		if (req !== undefined) {
			for (const t of TIMERS.set.slice(before))
				if (t.ms === COMMIT_TIMEOUT_MS) req.task = t;
				else if (t.ms === COMMIT_TIMEOUT_MS * 2) req.bound = t;
			req.said += WARNED.filter((w) => w.includes('vary_commit_unproved')).length;
		}
		const odd = WARNED.filter(
			(w) =>
				!['vary_commit_unproved', 'render_outlived_ttl', 'vary_settle_after_end'].some((c) =>
					w.includes(c)
				)
		);
		if (odd.length > 0) throw new Error(`the store said: ${odd.join(' | ')}`);
	}

	end(): void {
		for (const s of this.scopes) s.close();
	}
}

type Step =
	| { kind: 'get'; r: number; vec: string }
	| { kind: 'leave'; r: number }
	| { kind: 'evict'; p: number; k: string }
	| { kind: 'evstep'; ev: string }
	| { kind: 'edge'; k: K }
	| { kind: 'tick' }
	| { kind: 'deploy' }
	| { kind: 'lands' | 'answers' | 'capfrees' | 'hears' | 'alone' | 'headers'; r: number }
	| { kind: 'settle'; r: number; rd: string }
	| { kind: 'body'; r: number; failed: boolean }
	| { kind: 'nodeput'; r: number }
	| { kind: 'leafput'; r: number; how: string }
	| { kind: 'timeout' | 'kept' | 're2' | 'twice'; r: number };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The design's step from s to t. */
function step_of(s: State, t: State): Step {
	if (s.ev === 'idle' && t.ev !== 'idle') return { kind: 'evict', p: t.evp, k: t.evk };
	if (s.ev !== 'idle' && t.ev !== s.ev) return { kind: 'evstep', ev: s.ev };
	if (t.now > s.now) return { kind: 'tick' };
	if (t.build !== s.build) return { kind: 'deploy' };
	if (s.edge.k === 'none' && t.edge.k !== 'none')
		return { kind: 'edge', k: KEYS.find((k) => same(s.be[k], t.edge))! };
	for (let i = 0; i < s.q.length; i++) {
		const x = s.q[i]!;
		const y = t.q[i]!;
		const r = i + 1;
		if (x.ph === 'idle' && y.ph !== 'idle') return { kind: 'get', r, vec: y.vec };
		if (x.ph !== 'gone' && y.ph === 'gone') return { kind: 'leave', r };
		if (x.ph === 'lsent' && y.ph === 'lland') return { kind: 'lands', r };
		if (x.ph === 'lland' && y.ph !== 'lland') return { kind: 'answers', r };
		if (x.ph === 'cap' && y.ph !== 'cap') return { kind: 'capfrees', r };
		if (x.ph === 'wait' && (y.ph !== 'wait' || y.on !== x.on)) return { kind: 'hears', r };
		if (x.ph === 'alone' && y.ph === 'done') return { kind: 'alone', r };
		if (x.tk === 'rendering' && !x.hl && y.hl) return { kind: 'headers', r };
		if (x.tk === 'rendering' && y.tk !== 'rendering')
			return {
				kind: 'settle',
				r,
				rd: y.tk === 'committing' ? y.rds : x.vec === 'u' ? 'f' : 'none'
			};
		if (x.cp === 'run' && y.cp !== 'run') return { kind: 'kept', r };
		if (
			x.tk === 'committing' &&
			x.cp === 'wait' &&
			y.tk === 'ended' &&
			(x.pn === 'out' || x.pl === 'out')
		)
			return { kind: 'twice', r };
		if (x.cp === 'wait' && y.cp !== 'wait') return { kind: 're2', r };
		if (x.bp === 'body' && y.bp !== 'body') return { kind: 'body', r, failed: y.res === 'failed' };
		if (x.task && !y.task) return { kind: 'timeout', r };
		if (x.pn === 'out' && y.pn !== 'out') return { kind: 'nodeput', r };
		if (x.pl === 'out' && y.pl !== 'out') {
			const k = x.plk as K;
			const how =
				y.pl === 'true'
					? 'lands'
					: y.pl === 'false'
						? s.mode === 'nocas'
							? 'rate'
							: 'lands'
						: y.pl === 'nw'
							? 'nw'
							: same(s.be[k], t.be[k])
								? 'unk_lost'
								: 'unk_landed';
			return { kind: 'leafput', r, how };
		}
	}
	throw new Error('a step the rig cannot name');
}

/** A request's read of the root misses a stored entry: on a lagging backend, unless the design's
 *  walk went on from it (to the leaf of its value, or a hit at the root). With nothing valid
 *  there, both reads miss alike. */
const missed = (t: State, r: number): boolean => {
	const y = t.q[r - 1]!;
	return t.mode === 'lag' && !(y.ph === 'lsent' || (y.ph === 'done' && y.via === 'hit'));
};

async function take(rig: Rig, step: Step, s: State, t: State): Promise<void> {
	const req = (r: number) => rig.reqs.get(r)!;
	switch (step.kind) {
		case 'get':
			return rig.step('walk', step.r, missed(t, step.r), () => rig.ask(step.r, step.vec));
		case 'leave':
			return rig.step('walk', step.r, false, () => {
				const x = req(step.r);
				x.leave.abort();
				x.owner.close();
			});
		case 'evict':
			return rig.step('app', 0, false, () => {
				const store = step.p === 1 ? rig.s1 : rig.s2;
				store.evict(step.k === 'res' ? { resource: RES } : { varies: ['f'] }).then(
					() => {},
					() => {}
				);
			});
		case 'evstep':
			return rig.step('app', 0, false, () => {
				const ev = step.ev;
				if (ev === 'mark' || ev === 'mb' || ev === 'mbd') {
					const m = rig.take('mark');
					rig.metas.set(m.key, m.value);
					m.answer(true);
				} else if (ev === 'back') {
					const e = rig.take('evict');
					e.answer(rig.evict_now(e.sel));
				} else if (ev === 'hook') {
					const h = rig.take('hook');
					rig.purge(h.sel);
					h.answer();
				}
				// "drop" alone is no step of the code's: it drops as its mark answers
			});
		case 'edge':
			rig.edge = rig.entries.get(KEY_OF[step.k]) ?? null;
			return;
		case 'tick':
			rig.now++;
			return;
		case 'deploy':
			rig.build = 2;
			return;
		case 'lands': {
			const h = rig.held.find((x) => x.kind === 'leaf' && x.r === step.r && !x.landed) as
				| Extract<Held, { kind: 'leaf' }>
				| undefined;
			if (h === undefined) throw new Error(`request ${step.r} has no leaf read out`);
			h.landed = true;
			h.snap = t.q[step.r - 1]!.snap.k === 'none' ? null : (rig.entries.get(h.key)?.entry ?? null);
			return;
		}
		case 'answers':
			return rig.step('walk', step.r, false, () => {
				const h = rig.take('leaf', (x) => x.r === step.r && x.landed);
				h.answer(h.snap);
			});
		case 'capfrees':
			return rig.step('walk', step.r, missed(t, step.r), () =>
				rig.release(req(step.r).request, ['cap'])
			);
		case 'hears':
			return rig.step('walk', step.r, missed(t, step.r), () =>
				rig.release(req(step.r).request, ['hear'])
			);
		case 'alone':
			req(step.r).served = { via: 'own', value: null };
			return;
		case 'headers':
			return rig.step('walk', step.r, false, () => ticket_headers_left(req(step.r).ticket!));
		case 'settle':
			return rig.step('commit', step.r, false, () => {
				const x = req(step.r);
				if (s.q[step.r - 1]!.ph === 'render') x.served = { via: 'own', value: null };
				x.rd = step.rd;
				x.entry = Promise.withResolvers<string | null>();
				const varies = new Map<string, string | null>(
					step.rd === 'f' ? [['f', own_of(x.vec)]] : []
				);
				void x.ticket!.settle(x.entry.promise, { perVisitor: null, varies }, []);
			});
		case 'body':
			return rig.step('commit', step.r, false, () => {
				const x = req(step.r);
				if (step.failed) x.entry!.reject(new Error(`the render of request ${step.r} failed`));
				else x.entry!.resolve(`r${step.r}:${x.rd === 'f' ? own_of(x.vec) : '*'}`);
			});
		case 'nodeput':
			return rig.step('commit', step.r, false, () => {
				const h = rig.take('put', (p) => p.r === step.r && p.entry.kind === 'node');
				rig.entries.set(h.key, { entry: h.entry, o: h.o });
				h.done(true);
			});
		case 'leafput':
			return rig.step('commit', step.r, false, () => {
				const h = rig.take('put', (p) => p.r === step.r && p.entry.kind === 'leaf');
				const writes = rig.nocas || rig.older(rig.entries.get(h.key)?.entry, h.o);
				const write = () => rig.entries.set(h.key, { entry: h.entry, o: h.o });
				if (step.how === 'lands') {
					if (writes) write();
					h.done(writes);
				} else if (step.how === 'rate') h.done(false);
				else if (step.how === 'nw')
					h.fail(Object.assign(new Error('the backend wrote nothing'), { written: false }));
				else {
					if (step.how === 'unk_landed' && writes) write();
					h.fail(new Error('the put went, and its outcome is unknown'));
				}
			});
		case 'timeout':
			return rig.step('commit', step.r, false, () => TIMERS.fire(req(step.r).task));
		case 'kept':
			return rig.step('commit', step.r, false, () =>
				rig.release(req(step.r).ticket, ['writes', 'kept'])
			);
		case 're2':
			return rig.step('commit', step.r, false, () => rig.release(req(step.r).ticket, ['again']));
		case 'twice':
			// the put still out lands at a later step, after the ticket's end
			return rig.step('commit', step.r, false, () => TIMERS.fire(req(step.r).bound));
	}
}

/** An entry as the design's state reads it, from the backend's. */
function entry_of(s: Stored | null | undefined): string {
	if (s === null || s === undefined) return 'none';
	const e = s.entry;
	if (e.kind === 'node') return `node wr ${e.written / TICK} ex ${e.expires / TICK} b ${e.build}`;
	const [w, v] = e.value.split(':') as [string, string];
	return `leaf ${v} by ${w.slice(1)} rd ${e.read / TICK} wr ${e.written / TICK} ex ${e.expires / TICK} b ${e.build} tag ${s.o.tags.includes(F_TAG)}`;
}

function want_entry(e: MEntry): string {
	if (e.k === 'none') return 'none';
	if (e.k === 'node') return `node wr ${e.wr} ex ${e.ex} b ${e.b}`;
	return `leaf ${e.v} by ${e.w} rd ${e.rd} wr ${e.wr} ex ${e.ex} b ${e.b} tag ${e.tag}`;
}

const ticket_state = (t: Ticket<string> | null): string =>
	t === null ? 'none' : (t as unknown as { life: { $kind: string } }).life.$kind;

/** What differs between the code and the design's state t, or null. */
function differs(rig: Rig, t: State): string | null {
	for (const k of KEYS) {
		const got = rig.entries.get(KEY_OF[k]);
		const have = entry_of(got);
		const want = want_entry(t.be[k]);
		if (have !== want) return `the backend holds ${have} at ${k}; the design, ${want}`;
		if (got !== undefined && got.o.ttl !== got.entry.expires - got.entry.written)
			return `the entry at ${k} was put with ttl ${got.o.ttl}, written ${got.entry.written} and expiring ${got.entry.expires}`;
	}
	const edge = entry_of(rig.edge);
	if (edge !== want_entry(t.edge))
		return `the edge holds ${edge}; the design, ${want_entry(t.edge)}`;
	const runs = rig.s1.evicts_running() > 0;
	const want_runs = t.evr && t.evp === 1;
	if (runs !== want_runs)
		return `the store has ${runs ? 'an' : 'no'} evict running; the design, ${want_runs ? 'one' : 'none'}`;
	if (t.mode === 'shared') {
		const marked = [...rig.metas.values()].some((v) => v.startsWith('r.'));
		const want = t.evr && !(t.evp === 1 && t.ev === 'mbd');
		if (marked !== want)
			return `a mark says ${marked ? 'an' : 'no'} evict runs; the design, ${want ? 'one' : 'none'}`;
	}
	for (const k of KEYS) {
		const flying = rig.s1.flying(RES, WALK[k]);
		const want = t.q.some((x) => x.fly && x.w === k);
		if (flying !== want)
			return `the flight at ${k} is ${flying ? 'out' : 'not out'}; the design's, ${want ? 'out' : 'not'}`;
		const n = rig.s1.running(RES, WALK[k]);
		if (n !== t.cnt[k]) return `${n} renders of ${k} run; the design, ${t.cnt[k]}`;
	}
	for (let i = 0; i < t.q.length; i++) {
		const r = i + 1;
		const y = t.q[i]!;
		const x = rig.reqs.get(r);
		if (y.ph === 'idle') continue;
		if (x === undefined) return `request ${r} never came`;
		const tk = ticket_state(x.ticket);
		if (tk !== y.tk) return `request ${r}'s ticket is ${tk}; the design's, ${y.tk}`;
		const waits = x.got === null;
		const want_waits = ['lsent', 'lland', 'cap', 'wait'].includes(y.ph);
		if (waits !== want_waits)
			return `request ${r} ${waits ? 'still waits on the store' : 'was answered'}; the design's is at ${y.ph}`;
		if (
			y.ph === 'alone' &&
			!(x.got !== null && x.got !== STALE && 'alone' in x.got && x.got.alone === null)
		)
			return `request ${r} was not told to render with no ticket; the design's was`;
		if (y.ph === 'done') {
			if (x.served === null) return `request ${r} was not answered; the design's was (${y.via})`;
			const via = y.via === 'own' ? 'own' : 'hit';
			if (x.served.via !== via)
				return `request ${r} was answered by ${x.served.via === 'own' ? 'its own render' : 'a stored copy'}; the design's by ${y.via}`;
			if (via === 'hit') {
				const v = x.served.value!.split(':')[1];
				const ok = v === '*' || v === own_of(x.vec);
				if (ok !== y.gok)
					return `request ${r} (value ${x.vec}) was served ${x.served.value}; the design's was ${y.gok ? '' : 'not '}of its value`;
			}
		}
		if (x.said > 0 !== y.said)
			return `vary_commit_unproved was said ${x.said} times for request ${r}; the design, ${y.said ? 'once' : 'never'}`;
		const out = rig.held
			.filter((h): h is Extract<Held, { kind: 'put' }> => h.kind === 'put' && h.r === r)
			.map((h) => `${K_OF.get(h.key) ?? h.key}: ${entry_of(h)}`)
			.sort();
		const want_out: string[] = [];
		if (y.pn === 'out')
			want_out.push(`root: node wr ${y.plf.wr} ex ${y.plf.wr + Number(rig.ttl)} b ${y.plf.b}`);
		if (y.pl === 'out') want_out.push(`${y.plk}: ${want_entry(y.plf)}`);
		if (!same(out, want_out.sort()))
			return `request ${r}'s puts out are [${out.join('; ')}]; the design's, [${want_out.join('; ')}]`;
	}
	return null;
}

/** Walks `path` of `plan` with two new stores; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const rig = new Rig(plan.states[path[0]!]!.mode, Number(plan.sizes.Cap), Number(plan.sizes.Ttl));
	try {
		const at_start = differs(rig, plan.states[path[0]!]!);
		if (at_start) return `at the start: ${at_start}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			let step: Step | null = null;
			try {
				step = step_of(s, t);
				await take(rig, step, s, t);
			} catch (error) {
				return `step ${i}, ${JSON.stringify(step)}: ${(error as Error).message}`;
			}
			const d = differs(rig, t);
			if (d !== null) return `step ${i}, ${JSON.stringify(step)}: ${d}`;
		}
		return null;
	} finally {
		rig.end();
		await flush();
		TIMERS.set.length = 0;
	}
}

const describe_step = (s: State, t: State): string => {
	try {
		return JSON.stringify(step_of(s, t));
	} catch {
		return 'a step the rig cannot name';
	}
};

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = performance.now();
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map((x, i) => `  ${i + 1}. ${describe_step(plan.states[path[i]!]!, plan.states[x]!)}`);
			out.push([d, `mode ${plan.states[path[0]!]!.mode}, the walk:`, ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const sec = ((performance.now() - t0) / 1000).toFixed(1);
		process.stdout.write(
			`formal rig ${NAME}: ${plan.states.length} states, ${plan.walks.length} walks, ${steps} steps, ${sec} s\n`
		);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

export function rig_setup(): void {
	TIMERS.install();
	vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
		WARNED.push(args.map(String).join(' '));
	});
}

export function rig_teardown(): void {
	TIMERS.uninstall();
	vi.restoreAllMocks();
}
