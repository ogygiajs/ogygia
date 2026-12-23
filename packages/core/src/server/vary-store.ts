/**
 * THE VARY STORE: renders kept per vary values, one tree per resource. A node names the next vary a
 * render of the resource reads; a leaf is a render, keyed by the values of every vary it read. Every
 * answer path (a hit, a flight join, a walk again after `STALE`) walks the same tree.
 *
 * - `get` walks resource's varies for request (recomputing through owners), then hit, join or open.
 *   A joiner of the flight walks the outcome's entries before reading the store. So a store whose
 *   reads lag its writes never turns a stampede into serial renders, and a request that misses,
 *   renders and stores is followed by hits. A final miss (an owner could
 *   not recompute a vary before the render) renders without a flight and writes like an opener.
 *   Nodes are write-once and leaves are keyed by every value, so concurrent final misses cost
 *   repeated renders, never a wrong page.
 * - The cap: every ticket of a key passes the one cap, `STREAM_RENDERS_PER_KEY` renders of the key
 *   in this process (an opener, a released joiner and a final miss alike); the next visitor waits
 *   for one of them to end, and walks again. The count is a registry of the key's tickets, each
 *   held by its own scope, so the count's record is gone once they end.
 * - A ticket is a child scope of the store's with one end: its flight's answer, its count and
 *   `ended` are given in its scope's one `defer`, whatever closed it (its request while it
 *   renders, its commit's end, twice the commit's timeout, the store's end). Joiners are released
 *   when the headers leave: a streamed opener's flight lands then, and each joiner takes a ticket
 *   of its own. A left stream is a cut render and is never stored. Only a stream that closed whole
 *   is kept.
 * - The fence: a ticket is fresh while its stamp in the store's keyed world is unmoved, the marks it
 *   read (on a shared backend) are unchanged and say no evict runs, no evict of its resource runs
 *   in this process, and no other ticket of its resource is taking a stale write back. The walk's
 *   `valid` refuses a leaf of a resource while a ticket of it takes a stale write back, checked
 *   when the read is sent and when it answers.
 * - Whose a render is: the opener's request's (`get`: the page store), or its flight's (`share`:
 *   the region render cache). A shared render starts inside its flight and ends when the last call
 *   waiting on it leaves; each call still waiting is answered with what it rendered (a failure
 *   included) when the render is the same for it, and its opener always is.
 * - `evict`, in this order, whoever starts it: it is held in the store's evicts from its start
 *   until the backend answers; the mark ("running", short-lived) on a shared backend; the local
 *   fence; the flights; the backend; the mark again ("done", 24 h, or the "running" mark of an
 *   evict it found running, put back for that evict to end); then `evicted`. So a joiner let go by
 *   step 3 opens a ticket that already reads the new mark and stamp.
 */
import {
	backoffAfter,
	flights,
	noop,
	random,
	registry,
	say,
	scope,
	STALE,
	world,
	type Registry,
	type RunOf,
	type Scope,
	type Stale
} from '@ogygia/machine';
import { warn } from '../messages/server.ts';
import { render, vary_mark } from '../policies.ts';
import { request_scope } from '../plugin/request-scope.ts';
import { note_kept_leaf } from './rules.ts';
import { wait_until_of } from '../plugin/server.ts';
import { KitRequestStore } from './kit-request-store.ts';
import { unobserved } from './read-trace.ts';
import {
	commit_body,
	type BodyOut,
	type Commit,
	type CommitIO,
	type Fence
} from './vary-commit.ts';
import { bound_key, canon, resource_key, vary_key, vary_tag } from './vary-key.ts';
import type { PlannedPut } from './vary-plan.ts';
import type {
	BackendCaps,
	EvictSel,
	Got,
	Resource,
	Ticket,
	VaryBackend,
	VaryEntry,
	VaryOwner,
	VaryReads,
	VaryStore,
	VaryStores,
	Walk
} from '../plugin/vary.ts';

/** A vary store's commit: one task of `COMMIT_TIMEOUT_MS`, the same as a render's, and the whole
 *  commit (its evicts again included) within twice it. */
export const COMMIT_TIMEOUT_MS: number = render.deadline;

/** Renders of one key of a vary store that run at once in one process; the next visitor waits for
 *  one of them to end. */
export const STREAM_RENDERS_PER_KEY = 4;

/** Commits of one store in a row refused by an evict's move before it says
 *  `vary_commit_moved_streak`: bulk evicts outpace renders, and nothing is being stored. */
export const VARY_MOVED_STREAK = 10;

const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

/** The store-wide evict mark (a bulk evict's), and a resource's. */
const STORE_MARK = 'og.ev.*';
const mark_of = (rk: string | null): string => (rk === null ? STORE_MARK : `og.ev.${rk}`);
/** How long a "running" mark lasts (s): an evict whose process died stops fencing after it. */
const MARK_RUNNING_SEC = 60;
/** How long a "done" mark lasts (s): a ticket older than it is not fresh. */
const MARK_DONE_SEC = 86_400;

/** Where a rig holds a store's step (rules tier only; never in production): a joiner hears its
 *  flight, a visitor at the cap hears a render end, a commit's puts all settled, a commit's end is
 *  heard, and its second evict again. */
export type StepHold = (
	at: 'hear' | 'cap' | 'writes' | 'kept' | 'again',
	who: Request | Ticket<unknown>
) => Promise<void> | null;

export interface StoresOptions {
	/** The owner of a vary, by its name. */
	readonly owner: (name: string) => VaryOwner | undefined;
	/** The build entries are written for and valid in. */
	readonly build: () => string;
	/** This process's clock (epoch ms). Default `Date.now`. */
	readonly now?: () => number;
	/** Renders of one key at once. Default `STREAM_RENDERS_PER_KEY`. */
	readonly cap?: number;
	/** What the stores live in: closing it ends every ticket. */
	readonly owner_scope?: Scope;
	/** The platform's `waitUntil` for the running request, captured when a ticket is made. */
	readonly wait_until?: () => ((work: Promise<unknown>) => void) | null;
	/** A rig's hold on the stores' steps (rules tier only). */
	readonly hold?: StepHold;
	/** A hit is a read: the walk's varies, with the request's values, noted into the request's
	 *  read set, so what persists and what a view counts see what the copy was rendered with. */
	readonly note?: (request: Request, walk: Walk, resource: Resource) => void;
}

/** What a shared render answered: its value (null: none), or its failure. */
export type RenderAnswer<E> = { readonly value: E | null } | { readonly error: unknown };

/** What a flight answers its joiners. `answer`: a shared render's, and whether it is the same for
 *  every call of the walk (it read nothing per visitor, and no keyed vary past the walk). */
type Outcome<E> =
	| { readonly headersLeft: true }
	| {
			readonly headersLeft?: undefined;
			readonly entry: E | null;
			readonly entries: ReadonlyMap<string, VaryEntry<E>> | null;
			readonly answer?: { readonly value: E | null; readonly same: boolean };
	  };

/** A shared render: started with its ticket and the render's signal (aborted once nobody waits
 *  on it); it answers the ticket (`ticket_answer`), then settles it. */
export type ShareRender<E> = (t: Ticket<E>, signal: AbortSignal) => void;

/** A shared render's answer to one call: `own` when it was this call's render, `kept` when the
 *  store kept it. */
export type Shared<E> = { shared: E | null; own: boolean; kept: boolean; walk: Walk };

type WalkInput<E> = {
	kind: string;
	host: string;
	id: string;
	walk: string;
	answer: Promise<Outcome<E>>;
	/** A shared render's start, run by the flight with its signal; null: the opener's answer. */
	start: ((signal: AbortSignal) => Promise<Outcome<E>>) | null;
};

type Walked<E> = { hit?: { value: E }; walk: Walk; final?: boolean };

const TICKET = $machine<{ rendering: {}; committing: {}; ended: {} }>()({
	name: 'vary ticket',
	initial: 'rendering',
	steps: { rendering: ['committing', 'ended'], committing: ['ended'], ended: [] }
});

const NO_MARKS: readonly (string | null)[] = [];
const UNPROVED = 'unproved';
type Marks = readonly (string | null)[] | typeof UNPROVED;
const EMPTY = { kind: 'empty' } as const;

/** A ticket: one render of one walk of one resource, and its commit. */
class VaryTicket<E> implements Ticket<E> {
	readonly scope: Scope;
	readonly life: RunOf<typeof TICKET> = $machine.$run(TICKET);
	readonly resource: Resource;
	readonly rk: string;
	readonly walk: Walk;
	/** When the render began: a leaf it writes replaces only one written before it (`Once`). */
	readonly started: number;
	/** When the render read its data: every age counts from it. As it began, or (a store whose
	 *  renders read at `settle`) as it settled. */
	read: number;
	/** The fence's stamp: the keyed world's, and the marks read as the ticket was made. */
	readonly world: number;
	readonly marks: Promise<Marks | Stale>;
	/** A mark read since showed another evict: the ticket's stamp moved. */
	mark_moved = false;
	/** What its flight gets at its end, unless its commit stored. */
	outcome: Exclude<Outcome<E>, { headersLeft: true }> = { entry: null, entries: null };
	/** Its commit stored the page. */
	stored = false;
	/** A shared render's answer, and whether it is the same for every call of the walk. */
	#answer: RenderAnswer<E> | null = null;
	#same = false;
	/** What its render read, as it settled: its keyed varies, and its first per-visitor read. */
	keys: Walk = [];
	per_visitor: string | null = null;
	readonly #flight: PromiseWithResolvers<Outcome<E>> | null;
	readonly #ended = Promise.withResolvers<void>();
	readonly #store: Store<E>;
	readonly #keep: ((work: Promise<unknown>) => void) | null;

	constructor(
		store: Store<E>,
		resource: Resource,
		walk: Walk,
		flight: PromiseWithResolvers<Outcome<E>> | null,
		request_owner: Scope
	) {
		this.#store = store;
		this.resource = resource;
		this.rk = resource_key(resource);
		this.walk = walk;
		this.#flight = flight;
		this.scope = store.scope.child();
		const s = this.scope;
		s.defer(() => this.life.stop());
		s.defer(() => store.forget(this));
		store.running_of(this).add(this, s);
		store.tickets.add(this, s);
		this.started = store.now();
		this.read = this.started;
		this.world = store.fence.stamp();
		this.marks = store.shared
			? s.task(() => store.read_marks(this.rk, null))
			: Promise.resolve(NO_MARKS);
		this.#keep = store.wait_until();
		s.defer(() => this.#end());
		request_owner.defer(() => {
			if (this.life.$kind === 'rendering') s.close();
		});
	}

	/** Resolves once the ticket ended: its flight answered, its count given back. */
	get ended(): Promise<void> {
		return this.#ended.promise;
	}

	/** The ticket's one end: every end effect, and only here. */
	#end(): void {
		if (this.life.$kind !== 'ended') this.life.$go('ended');
		// a flight already landed (its headers left) is left as it is
		const a = this.#answer;
		if (a !== null && 'error' in a) this.#flight?.reject(a.error);
		else
			this.#flight?.resolve(
				a === null
					? this.outcome
					: { ...this.outcome, answer: { value: a.value, same: this.#same } }
			);
		this.#ended.resolve();
	}

	/** A shared render's answer; a failure ends the ticket. False once the ticket has ended (nobody
	 *  waits on it, or an evict let its flight go): then it is not settled. */
	answer(a: RenderAnswer<E>): boolean {
		if (this.life.$kind !== 'rendering') return false;
		this.#answer = a;
		if ('error' in a) this.scope.close();
		return 'value' in a;
	}

	/** A streamed opener's headers left: its joiners are let go to render for themselves. Not an
	 *  end: the ticket renders on, and its end finds the flight landed. */
	headers_left(): void {
		this.#flight?.resolve({ headersLeft: true });
	}

	settle(
		entry: E | null | PromiseLike<E | null>,
		reads: VaryReads,
		tags: readonly string[]
	): Promise<void> {
		if (this.life.$kind !== 'rendering') {
			warn('vary_settle_after_end', { store: this.#store.name });
			return Promise.resolve();
		}
		this.life.$go('committing');
		if (this.#store.read_at === 'settle') this.read = this.#store.now();
		const keys = this.#store.keyed(reads);
		this.keys = keys;
		this.per_visitor = reads.perVisitor;
		this.#same = reads.perVisitor === null && within(keys, this.walk);
		if (reads.perVisitor !== null || !within(this.walk, keys)) {
			this.scope.close();
			return Promise.resolve();
		}
		const kept = this.#store.commit(this, entry, keys, tags);
		if (this.#keep !== null)
			try {
				this.#keep(kept);
				// oxlint-disable-next-line ogygia/no-silent-failures -- a platform that refuses it: the commit runs on by itself
			} catch {}
		return kept;
	}
}

/** Every pair of `walk` is among `keys`. */
function within(walk: Walk, keys: Walk): boolean {
	return walk.every(([name, value]) => keys.some(([n, v]) => n === name && v === value));
}

/** The same varies, in any order. */
function same_varies(a: Walk, b: Walk): boolean {
	return a.length === b.length && within(a, b);
}

/** The id an evict's mark carries, and whether it says the evict still runs. */
const mark_id = (v: string | null): string | null => (v === null ? null : v.slice(2));
const mark_runs = (v: string | null): boolean => v !== null && v.startsWith('r.');

class Store<E> implements VaryStore<E> {
	readonly name: string;
	readonly scope: Scope;
	readonly shared: boolean;
	readonly fence = world.keyed<string>();
	/** Every ticket open, and each key's (its walk's) running ones. */
	readonly tickets: Registry<VaryTicket<E>> = registry();
	readonly #running = new Map<string, Registry<VaryTicket<E>>>();
	/** The evicts running in this process, by resource key (null: a bulk evict). */
	readonly #evicts: Registry<string | null> = registry();
	readonly #backend: VaryBackend<E>;
	readonly #caps: BackendCaps;
	readonly #ttl: (e: E) => number;
	readonly #evicted: ((sel: EvictSel, resources: readonly Resource[]) => Promise<void>) | undefined;
	readonly #o: StoresOptions;
	readonly #cap: number;
	/** When its renders read their data, which every age counts from. */
	readonly read_at: 'start' | 'settle';
	readonly #said = say();
	/** Commits refused by a move, in all; and in a row. */
	moved = 0;
	#streak = 0;
	/** The flight a request opened, by the request: let go when its streamed headers leave. */
	readonly #opened = new WeakMap<Request, VaryTicket<E>>();
	/** Resources this process wrote or read, by id: a bulk evict returns the ones it reached. */
	readonly #known = new Map<string, Resource>();
	readonly #walks = flights.keyed<WalkInput<E>>()({
		name: 'vary walks',
		key: ['kind', 'host', 'id', 'walk'],
		ignore: {
			answer: "the opener's own render of the same walk",
			start: 'the shared render of the same walk, started by the call that opens the flight'
		},
		run: (input, signal) => (input.start === null ? input.answer : input.start(signal)),
		keep: 0
	});

	constructor(o: StoresOptions, parent: Scope, open: OpenStore<E>) {
		this.#o = o;
		this.name = open.name;
		this.#backend = open.backend;
		this.#caps = open.backend.caps;
		this.shared = this.#caps.shared;
		this.#ttl = open.ttl;
		this.#evicted = open.evicted;
		this.#cap = o.cap ?? STREAM_RENDERS_PER_KEY;
		this.read_at = open.readAt ?? 'start';
		this.scope = parent.child();
		this.scope.adopt(this.#walks);
	}

	now(): number {
		return (this.#o.now ?? Date.now)();
	}

	wait_until(): ((work: Promise<unknown>) => void) | null {
		if (this.#o.wait_until) return this.#o.wait_until();
		const event = KitRequestStore.event() as { platform?: unknown } | null;
		return wait_until_of(event?.platform);
	}

	#hold(at: Parameters<StepHold>[0], who: Request | Ticket<unknown>): Promise<void> | null {
		return RULES && this.#o.hold ? this.#o.hold(at, who) : null;
	}

	#key(key: string): string {
		return bound_key(key, this.#caps.maxKeyBytes);
	}

	running_of(t: VaryTicket<E>): Registry<VaryTicket<E>> {
		const k = vary_key(t.resource, t.walk);
		let run = this.#running.get(k);
		if (run === undefined) this.#running.set(k, (run = registry()));
		return run;
	}

	/** A ticket's scope closed: its key's registry goes once it is empty. */
	forget(t: VaryTicket<E>): void {
		const k = vary_key(t.resource, t.walk);
		const run = this.#running.get(k);
		if (run !== undefined && run.size === 0) this.#running.delete(k);
	}

	/** Renders of `resource` at `walk` running in this process (rules, tests). */
	running(resource: Resource, walk: Walk): number {
		return this.#running.get(vary_key(resource, walk))?.size ?? 0;
	}

	/** Evicts running in this process (rules, tests). */
	evicts_running(): number {
		return this.#evicts.size;
	}

	/** The flight out for `resource` at `walk` (rules, tests). */
	flying(resource: Resource, walk: Walk): boolean {
		return (
			this.#walks.peek({
				kind: resource.kind,
				host: resource.host,
				id: resource.id,
				walk: canon(walk)
			})?.kind === 'flying'
		);
	}

	/** An entry this build and host may use now (and checks `expires` on every read, whatever the
	 *  backend's own ttl). */
	valid(resource: Resource, e: VaryEntry<E> | null | Stale): e is VaryEntry<E> {
		return (
			e !== null &&
			e !== STALE &&
			e.build === this.#o.build() &&
			e.host === resource.host &&
			this.now() < e.expires
		);
	}

	/** A ticket of `rk` other than `but` is taking a stale write back: committing, its stamp moved. */
	retracting(rk: string, but: VaryTicket<E> | null = null): boolean {
		for (const t of this.tickets)
			if (t !== but && t.rk === rk && t.life.$kind === 'committing' && this.#moved(t)) return true;
		return false;
	}

	#moved(t: VaryTicket<E>): boolean {
		return t.mark_moved || !this.fence.fresh(t.world, [t.rk]);
	}

	#evicting(rk: string): boolean {
		for (const e of this.#evicts) if (e === null || e === rk) return true;
		return false;
	}

	/** The marks of `rk` and the store's, read together. */
	async read_marks(rk: string, io: CommitIO<E> | null): Promise<Marks> {
		const keys = [this.#key(mark_of(rk)), this.#key(STORE_MARK)];
		try {
			const read = await Promise.all(
				keys.map((k) => (io === null ? this.#backend.meta.get(k) : io.meta(k)))
			);
			return read.includes(STALE) ? UNPROVED : (read as (string | null)[]);
			// oxlint-disable-next-line ogygia/no-silent-failures -- a failed read leaves the fence unproved, said as vary_commit_unproved
		} catch {
			return UNPROVED;
		}
	}

	/** The ticket's fence: fresh, moved by an evict, or unproved (a mark read failed). */
	async fresh(t: VaryTicket<E>, io: CommitIO<E>): Promise<Fence> {
		if (this.shared) {
			const before = await t.marks;
			const now = await this.read_marks(t.rk, io);
			if (before === STALE || before === UNPROVED || now === UNPROVED) return 'unproved';
			for (let i = 0; i < now.length; i++) {
				if (mark_id(now[i]!) !== mark_id(before[i] ?? null)) t.mark_moved = true;
				if (mark_runs(now[i]!)) return 'moved';
			}
		}
		if (this.#moved(t) || this.#evicting(t.rk) || this.retracting(t.rk, t)) return 'moved';
		return 'fresh';
	}

	/** The varies of `reads` this store keys by: read with a value, and owned by an owner that can
	 *  recompute them, in first-read order. Settle gets the reads of the whole render, so a streamed
	 *  page's stored copy is keyed on every read, after the first yield included. */
	keyed(reads: VaryReads): Walk {
		const out: (readonly [string, string])[] = [];
		for (const [name, value] of reads.varies ?? [])
			if (value !== null && this.#o.owner(name)?.recompute !== undefined) out.push([name, value]);
		return out;
	}

	/** The owner's own read of the visitor (its cookie, its header) is the lookup's, never the
	 *  render's: noted, it would make every later render of the page per-visitor. */
	async #recompute(request: Request, name: string): Promise<string | undefined> {
		const owner = this.#o.owner(name);
		return owner?.recompute === undefined
			? undefined
			: unobserved(() => owner.recompute!(request, name));
	}

	#changes(name: string, value: string): number {
		return this.#o.owner(name)?.changesAt?.(name, value) ?? Infinity;
	}

	/** A leaf or node at `key`, if valid: a leaf of a resource a ticket is taking a stale write back
	 *  of is refused, checked when the read is sent and when it answers. */
	async #read(resource: Resource, key: string): Promise<VaryEntry<E> | null> {
		const rk = resource_key(resource);
		const sent = this.retracting(rk);
		const e = await this.#backend.get(this.#key(key));
		if (!this.valid(resource, e)) return null;
		if (e.kind === 'leaf' && (sent || this.retracting(rk))) return null;
		return e;
	}

	/** The walk from `from` at once, when the backend answers at once (one in this process) and
	 *  the walk meets no node (a node's owner may answer later); else null, and the walk is `#walk`'s.
	 *  So a call to a store in memory opens or joins its flight in the same step it was made. */
	#walk_now(
		resource: Resource,
		from: Walk,
		entries: ReadonlyMap<string, VaryEntry<E>> | null
	): Walked<E> | null {
		const key = vary_key(resource, from);
		let e = entries?.get(key) ?? null;
		if (e !== null && e.kind === 'leaf' && !this.valid(resource, e)) e = null;
		if (e === null) {
			if (this.#backend.getNow === undefined) return null;
			const now = this.#backend.getNow(this.#key(key));
			const rk = resource_key(resource);
			e = this.valid(resource, now) && !(now.kind === 'leaf' && this.retracting(rk)) ? now : null;
		}
		if (e === null) return { walk: from };
		if (e.kind === 'node') return null;
		return this.#leaf(resource, e, from);
	}

	/** A leaf the walk reached: a hit when its varies are the walk's. */
	#leaf(resource: Resource, e: VaryEntry<E> & { kind: 'leaf' }, walk: Walk): Walked<E> {
		if (!same_varies(e.varies, walk)) {
			warn('postrender_vary_conflict', { store: this.name });
			return { walk, final: true };
		}
		this.#known.set(resource.id, resource);
		return { hit: { value: e.value }, walk };
	}

	/** The walk from `from`, over the joined flight's own writes first (`entries`), then the store. */
	async #walk(
		resource: Resource,
		request: Request,
		from: Walk,
		entries: ReadonlyMap<string, VaryEntry<E>> | null
	): Promise<Walked<E>> {
		let walk = from;
		for (;;) {
			const key = vary_key(resource, walk);
			let e = entries?.get(key) ?? null;
			if (e !== null && e.kind === 'leaf' && !this.valid(resource, e)) e = null;
			e ??= await this.#read(resource, key);
			if (e === null) return { walk };
			if (e.kind === 'node') {
				const v = await this.#recompute(request, e.name);
				if (v === undefined) return { walk, final: true };
				walk = [...walk, [e.name, v]];
				continue;
			}
			return this.#leaf(resource, e, walk);
		}
	}

	get(resource: Resource, request: Request, signal: AbortSignal): Promise<Got<E> | Stale> {
		return this.get_in(resource, request, signal, request_scope(request));
	}

	/** `get`, with the render owned by `owner` (a request's scope): its end before `settle` cuts the
	 *  ticket. */
	get_in(
		resource: Resource,
		request: Request,
		signal: AbortSignal,
		owner: Scope
	): Promise<Got<E> | Stale> {
		return this.#get(resource, request, signal, owner, null) as Promise<Got<E> | Stale>;
	}

	/** `get` for a render that is its flight's: `render` runs inside the flight the call opens (or
	 *  alone, for a final miss), and every call is answered with it when it is the same for that
	 *  call; any other call renders alone, ticketless. A failed render fails the calls it answers. */
	share(
		resource: Resource,
		request: Request,
		signal: AbortSignal,
		render: ShareRender<E>
	): Promise<{ hit: E; walk: Walk } | Shared<E> | { alone: null; walk: Walk } | Stale> {
		return this.#get(resource, request, signal, this.scope, render) as Promise<
			{ hit: E; walk: Walk } | Shared<E> | { alone: null; walk: Walk } | Stale
		>;
	}

	/** A shared render's ticket, owned by a scope that ends as `signal` aborts (its flight's: the
	 *  last call waiting on it left, or an evict let it go), its render started. */
	#start(
		resource: Resource,
		walk: Walk,
		signal: AbortSignal,
		render: ShareRender<E>
	): { ticket: VaryTicket<E>; answer: Promise<Outcome<E>> } {
		const own = this.scope.child();
		own.on(signal, 'abort', () => own.close());
		const answer = Promise.withResolvers<Outcome<E>>();
		const ticket = new VaryTicket(this, resource, walk, answer, own);
		ticket.scope.defer(() => own.close());
		render(ticket, ticket.scope.signal);
		return { ticket, answer: answer.promise };
	}

	async #get(
		resource: Resource,
		request: Request,
		signal: AbortSignal,
		owner: Scope,
		render: ShareRender<E> | null
	): Promise<Got<E> | Shared<E> | Stale> {
		if (signal.aborted) return STALE;
		const waits = owner.child();
		waits.on(signal, 'abort', () => waits.close());
		try {
			let r = this.#walk_now(resource, [], null) ?? (await this.#walk(resource, request, [], null));
			let released = false;
			for (;;) {
				if (r.hit !== undefined) {
					this.#o.note?.(request, r.walk, resource);
					return { hit: r.hit.value, walk: r.walk };
				}
				// ONE cap, before ANY ticket; from this check to the ticket's add there is no await
				const run = this.#running.get(vary_key(resource, r.walk));
				if (run !== undefined && run.size >= this.#cap) {
					const ends = [...run].map((t) => t.ended);
					$await(
						waits.task(() => Promise.race(ends)),
						STALE
					);
					await this.#hold('cap', request);
					r = await this.#walk(resource, request, r.walk, null);
					released = false;
					continue;
				}
				if (r.final === true || released) {
					if (render === null)
						return { alone: new VaryTicket(this, resource, r.walk, null, owner), walk: r.walk };
					// a shared render of its own: answered to this call alone
					const { ticket, answer } = this.#start(resource, r.walk, signal, render);
					const out = $await(
						waits.task(() => answer),
						STALE
					);
					return this.#own(ticket, out, r.walk);
				}
				const input = {
					kind: resource.kind,
					host: resource.host,
					id: resource.id,
					walk: canon(r.walk)
				};
				let mine: VaryTicket<E> | null = null;
				let out: Outcome<E> | Stale;
				if (render !== null) {
					const walk = r.walk;
					out = await this.#walks.get(
						{
							...input,
							answer: NEVER as Promise<Outcome<E>>,
							start: (flight) => {
								const started = this.#start(resource, walk, flight, render);
								mine = started.ticket;
								return started.answer;
							}
						},
						{ signal }
					);
				} else {
					if (this.#walks.peek(input)?.kind !== 'flying') {
						const answer = Promise.withResolvers<Outcome<E>>();
						// the opener does not wait on its own flight: its ticket answers it
						// oxlint-disable-next-line ogygia/no-silent-failures -- the flight's answer is the ticket's own outcome; joiners hear it
						this.#walks.get({ ...input, answer: answer.promise, start: null }).then(noop, noop);
						const opened = new VaryTicket(this, resource, r.walk, answer, owner);
						this.#opened.set(request, opened);
						return { open: opened, walk: r.walk };
					}
					out = await this.#walks.get(
						{ ...input, answer: NEVER as Promise<Outcome<E>>, start: null },
						{ signal }
					);
				}
				if (signal.aborted) return STALE;
				await this.#hold('hear', request);
				if (out === STALE) {
					r = await this.#walk(resource, request, r.walk, null);
					continue;
				}
				if (out.headersLeft) {
					released = true;
					continue;
				}
				if (mine !== null) return this.#own(mine, out, r.walk);
				if (out.answer?.same === true) {
					this.#o.note?.(request, r.walk, resource);
					return { shared: out.answer.value, own: false, kept: false, walk: r.walk };
				}
				if (out.entry === null) return { alone: null, walk: r.walk };
				r = await this.#walk(resource, request, r.walk, out.entries);
			}
		} finally {
			waits.close();
		}
	}

	/** A call's own shared render, as its ticket answered it. */
	#own(
		t: VaryTicket<E>,
		out: Outcome<E> | Stale,
		walk: Walk
	): Shared<E> | Stale | { alone: null; walk: Walk } {
		if (out === STALE || out.headersLeft) return STALE;
		if (out.answer === undefined) return { alone: null, walk };
		return { shared: out.answer.value, own: true, kept: t.stored, walk };
	}

	async walk(
		resource: Resource,
		request: Request
	): Promise<{ readonly names: readonly string[]; get(name: string): string | undefined } | null> {
		const values = new Map<string, string | undefined>();
		let walk: Walk = [];
		for (;;) {
			const e = await this.#read(resource, vary_key(resource, walk));
			if (e === null || e.kind === 'leaf') break;
			const v = await this.#recompute(request, e.name);
			values.set(e.name, v);
			if (v === undefined) break;
			walk = [...walk, [e.name, v]];
		}
		if (values.size === 0) return null;
		const names = Object.freeze([...values.keys()]);
		return { names, get: (name) => values.get(name) };
	}

	read(resource: Resource, walk: Walk): Promise<VaryEntry<E> | null> {
		return this.#read(resource, vary_key(resource, walk));
	}

	/** `request`'s streamed headers left: the flight it opened lets its joiners go. */
	headers_left(request: Request): void {
		this.#opened.get(request)?.headers_left();
	}

	/** The body's guard: the backend, reached only while the task is live. */
	#guard(signal: AbortSignal): CommitIO<E> & { readonly puts: Promise<unknown>[] } {
		const backend = this.#backend;
		const key = (k: string) => this.#key(k);
		const puts: Promise<unknown>[] = [];
		// each put: may it have written (pending counts, as one still out when the task ended)
		const may: boolean[] = [];
		const late = <T>(p: Promise<T>): Promise<T | Stale> =>
			p.then((v) => (signal.aborted ? STALE : v));
		return {
			puts,
			get: (k) => (signal.aborted ? Promise.resolve(STALE) : late(backend.get(key(k)))),
			meta: (k) => (signal.aborted ? Promise.resolve(STALE) : late(backend.meta.get(key(k)))),
			put: (p: PlannedPut<E>) => {
				if (signal.aborted) return Promise.resolve(STALE);
				const i = may.push(true) - 1;
				const sent = backend.put(key(p.key), p.entry, p.o);
				puts.push(
					sent.then(
						(wrote) => {
							may[i] = wrote;
						},
						(error: unknown) => {
							may[i] = (error as { written?: unknown } | null)?.written !== false;
						}
					)
				);
				return sent;
			},
			writes: () => Promise.all(puts).then(noop),
			get mayHaveWritten() {
				return may.includes(true);
			}
		};
	}

	/** The commit: a task of the ticket's scope, its body behind the guard; then the wrapper. */
	commit(
		t: VaryTicket<E>,
		entry: E | null | PromiseLike<E | null>,
		keys: Walk,
		tags: readonly string[]
	): Promise<void> {
		t.scope.timeout(() => t.scope.close(), COMMIT_TIMEOUT_MS * 2);
		const task = t.scope.child();
		task.timeout(() => task.close(), COMMIT_TIMEOUT_MS);
		const io = this.#guard(task.signal);
		const held: CommitIO<E> = {
			get: (k) => io.get(k),
			meta: (k) => io.meta(k),
			put: (p) => io.put(p),
			writes: async () => {
				await io.writes();
				await this.#hold('writes', t);
			},
			get mayHaveWritten() {
				return io.mayHaveWritten;
			}
		};
		const r = task.task(async (): Promise<BodyOut<E> | typeof EMPTY> => {
			const e = await entry;
			if (e === null) return EMPTY;
			return commit_body(held, this.#commit_of(t, e, keys, tags));
		});
		return r
			.then(
				(out) => {
					task.close();
					return this.#kept(t, io, out);
				},
				(error: unknown) => {
					task.close();
					return this.#kept(t, io, { kind: 'failed', error });
				}
			)
			.finally(() => t.scope.close());
	}

	#commit_of(t: VaryTicket<E>, e: E, keys: Walk, tags: readonly string[]): Commit<E> {
		const store_ttl = this.#ttl(e);
		const all = [...t.walk, ...keys];
		return {
			resource: t.resource,
			walk: t.walk,
			keys,
			entry: e,
			tags,
			started: t.started,
			read: t.read,
			build: this.#o.build(),
			now: () => this.now(),
			ttl: () => {
				const now = this.now();
				let t_left = store_ttl - (now - t.read);
				for (const [name, value] of all)
					t_left = Math.min(t_left, this.#changes(name, value) - now);
				return t_left;
			},
			changed: () => store_ttl - (this.now() - t.read) > 0,
			node_ttl: (name, value, at) => Math.min(store_ttl, this.#changes(name, value) - at),
			fresh: (io) => this.fresh(t, io),
			valid: (x): x is VaryEntry<E> => this.valid(t.resource, x)
		};
	}

	/** What the wrapper does with the body's outcome: records a stored one, says one it could not
	 *  prove, and evicts again, now and once every put settled, whatever may have landed.
	 *  `vary_commit_unproved` is said for every commit that ends without proving it stored a fresh
	 *  page or that it stored nothing (a move and an expiry prove it stored nothing). */
	async #kept(
		t: VaryTicket<E>,
		io: CommitIO<E>,
		out: BodyOut<E> | typeof EMPTY | Stale
	): Promise<void> {
		await this.#hold('kept', t);
		if (out !== STALE) {
			if (out.kind === 'empty') return;
			if (out.kind === 'stored') {
				t.outcome = { entry: out.entry, entries: out.stored };
				t.stored = true;
				if (RULES)
					for (const e of out.stored.values())
						if (e.kind === 'leaf') note_kept_leaf(this.name, e.varies, t.keys, t.per_visitor);
				this.#known.set(t.resource.id, t.resource);
				this.#streak = 0;
				this.#said.ok(`${this.name} moved`);
				this.#said.ok(`${this.name} outlived`);
				return;
			}
			if (out.kind === 'expired') {
				// (a value that ends now leaves nothing to keep: the render was not slow)
				if (out.changed) return;
				this.#said.once(`${this.name} outlived`, () =>
					warn('render_outlived_ttl', { store: this.name })
				);
				return;
			}
		}
		if (out !== STALE && out.kind === 'moved') {
			this.moved++;
			if (++this.#streak >= VARY_MOVED_STREAK)
				this.#said.once(`${this.name} moved`, () =>
					warn('vary_commit_moved_streak', { store: this.name, streak: VARY_MOVED_STREAK })
				);
		} else
			warn(
				'vary_commit_unproved',
				{
					store: this.name,
					why: out === STALE ? 'timeout' : 'failed',
					mayHaveWritten: io.mayHaveWritten
				},
				out === STALE ? undefined : out.error
			);
		// a put the backend knows it did not write needs none
		if (!io.mayHaveWritten) return;
		const sel = { resource: t.resource };
		await this.#again(sel);
		// every issued put, however slow, within the ticket's bound
		// (STALE: the ticket's bound ended the wait; the second evict runs then too)
		const settled = t.scope.task(() => io.writes());
		if ((await settled) !== STALE) await this.#hold('again', t);
		await this.#again(sel);
	}

	/** An evict again of the commit's own: the evict's one path, edges included. */
	async #again(sel: EvictSel): Promise<void> {
		try {
			await this.evict(sel);
			// oxlint-disable-next-line ogygia/no-silent-failures -- only its mark failed: its fence, flights and backend steps ran, and another process may graft until its own fence check (a stated limit)
		} catch {}
	}

	async evict(sel: EvictSel): Promise<readonly Resource[]> {
		const rk = 'resource' in sel ? resource_key(sel.resource) : null;
		const life = this.scope.child();
		this.#evicts.add(rk, life);
		let failed: unknown = null;
		let ids: readonly string[];
		try {
			const id = this.shared ? random.uuid() : null;
			const mark = this.#key(mark_of(rk));
			// an evict already running (this process's or another's): its "running" mark is put back
			// at the end, for it to end
			let prior: string | null = null;
			if (id !== null) {
				const was = await this.#meta(mark);
				prior = mark_runs(was) ? was : null;
				failed = await this.#mark(mark, `r.${id}`, MARK_RUNNING_SEC);
			}
			if (rk === null) this.fence.bump();
			else this.fence.bump([rk]);
			this.#walks.drop((k) => rk === null || `${k.kind}\0${k.host}\0${k.id}` === rk);
			ids = await this.#backend.evict(backend_sel(sel));
			// "done" only over its own "running" (a mark another evict wrote since is that evict's to
			// end), or the running one it found put back (a "running" mark whose evict died ends by
			// its short ttl)
			if (id !== null && failed === null && (await this.#meta(mark)) === `r.${id}`)
				failed =
					prior === null
						? await this.#mark(mark, `d.${id}`, MARK_DONE_SEC)
						: await this.#mark(mark, prior, MARK_RUNNING_SEC);
		} finally {
			life.close();
		}
		const resources = ids.map(
			(id) =>
				('resource' in sel && sel.resource.id === id ? sel.resource : this.#known.get(id)) ?? {
					kind: 'page' as const,
					id,
					host: ''
				}
		);
		if (this.#evicted !== undefined)
			try {
				await this.#evicted(sel, resources);
			} catch (error) {
				warn('vary_evicted_failed', { store: this.name }, error);
			}
		if (failed !== null) throw failed;
		return resources;
	}

	/** A mark as it is now; a read that fails reads as a "running" mark of no evict's, which the
	 *  fence reads as running until its short ttl. */
	async #meta(key: string): Promise<string | null> {
		try {
			return await this.#backend.meta.get(key);
			// oxlint-disable-next-line ogygia/no-silent-failures -- read as running: the mark stays "running" until its short ttl
		} catch {
			return 'r.';
		}
	}

	/** Writes an evict mark, tried by `vary_mark`; the error it gave up with, or null. */
	async #mark(key: string, value: string, ttl: number): Promise<unknown> {
		const start = this.now();
		for (let n = 1; ; n++) {
			let error: unknown;
			try {
				if (await this.#backend.meta.put(key, value, { ttl })) return null;
				error = new Error(`the backend refused the evict mark ${key}`);
			} catch (thrown) {
				error = thrown;
			}
			const wait = mark_wait(n, this.#caps);
			if (n >= vary_mark.attempts || this.now() - start + wait > vary_mark.deadline) return error;
			await new Promise<void>((r) => this.scope.timeout(r, wait));
		}
	}
}

const NEVER: Promise<never> = new Promise(noop);

/** How long a refused evict mark waits before its next attempt: `vary_mark`'s backoff, and never
 *  less than one of the key's write windows (`1000 / keyWritesPerSec`), so a backend that takes one
 *  write a second to a key gets its retry in the next second, not in the same one (#153). */
export function mark_wait(n: number, caps: BackendCaps): number {
	const backoff = backoffAfter(vary_mark, n);
	const per_sec = caps.keyWritesPerSec;
	return per_sec === undefined || per_sec <= 0 ? backoff : Math.max(backoff, 1000 / per_sec);
}

/** What the backend evicts for `sel`: a resource by its id, a prefix of ids, tags, or the varies'
 *  tags. */
function backend_sel(
	sel: EvictSel
): { ids: readonly string[] } | { idPrefix: string } | { tags: readonly string[] } {
	if ('resource' in sel) return { ids: [sel.resource.id] };
	if ('prefix' in sel) return { idPrefix: sel.prefix };
	if ('tags' in sel) return { tags: sel.tags };
	return { tags: sel.varies.map(vary_tag) };
}

/** A store's ticket: let its joiners go as its streamed render's headers leave (core calls it when
 *  a streamed opener's headers leave). */
export function ticket_headers_left(t: Ticket<unknown>): void {
	if (t instanceof VaryTicket) t.headers_left();
}

/** A shared render's answer to its ticket: false once the ticket has ended (do not settle it). */
export function ticket_answer<E>(t: Ticket<E>, a: RenderAnswer<E>): boolean {
	return t instanceof VaryTicket && (t as VaryTicket<E>).answer(a);
}

/** Whether a ticket's commit stored its page (once `settle`'s promise resolved). */
export function ticket_stored(t: Ticket<unknown>): boolean {
	return t instanceof VaryTicket && t.stored;
}

/** A store as core and its rigs see it (internal). */
export type CoreVaryStore<E> = VaryStore<E> & {
	readonly name: string;
	get_in(
		resource: Resource,
		request: Request,
		signal: AbortSignal,
		owner: Scope
	): Promise<Got<E> | Stale>;
	share(
		resource: Resource,
		request: Request,
		signal: AbortSignal,
		render: ShareRender<E>
	): Promise<{ hit: E; walk: Walk } | Shared<E> | { alone: null; walk: Walk } | Stale>;
	running(resource: Resource, walk: Walk): number;
	flying(resource: Resource, walk: Walk): boolean;
	headers_left(request: Request): void;
	evicts_running(): number;
	readonly moved: number;
};

/** The stores of one app: `open` one per cache; `evict` reaches every one by tags or varies. */
/** What a store is opened with (`VaryStores.open`'s). */
export type OpenStore<E> = {
	name: string;
	backend: VaryBackend<E>;
	ttl: (e: E) => number;
	evicted?: (sel: EvictSel, resources: readonly Resource[]) => Promise<void>;
	/** When a render read its data, which every age counts from: as its ticket was made (the
	 *  default: a page reads its data first, in its loads), or as it settled (the region render
	 *  cache: a region's age counts from its landing, as it always has). */
	readAt?: 'start' | 'settle';
};

export function vary_stores(o: StoresOptions): Omit<VaryStores, 'open'> & {
	open<E>(open: OpenStore<E>): CoreVaryStore<E>;
	/** The open store of that name, the last opened. */
	named(name: string): VaryStore<unknown> | undefined;
	/** A streamed answer's headers left: every flight `request` opened lets its joiners go. */
	headers_left(request: Request): void;
	readonly scope: Scope;
} {
	const own = o.owner_scope ?? scope();
	const open: Store<unknown>[] = [];
	return {
		scope: own,
		open<E>(opts: OpenStore<E>): CoreVaryStore<E> {
			const store = new Store<E>(o, own, opts as never);
			open.push(store as Store<unknown>);
			store.scope.defer(() => open.splice(open.indexOf(store as Store<unknown>), 1));
			return store;
		},
		named(name) {
			return open.findLast((s) => s.name === name);
		},
		headers_left(request) {
			for (const s of open) s.headers_left(request);
		},
		async evict(sel) {
			const all = await Promise.all(open.map((s) => s.evict(sel)));
			return all.flat();
		}
	};
}
