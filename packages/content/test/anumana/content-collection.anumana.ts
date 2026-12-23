/**
 * ContentCollection (internal/formal/designs/ContentCollection.tla,
 * promises/ContentCollectionPromise.tla) on the real `Collection`: a collection built in a module
 * run of its own (`defineRun`), over a live source that is a remote. Its `init` and `refs` are
 * requests that land in any order and may fail (`refs` reads the version the source had when it was
 * called); `live()` gives an iterator whose pulls the source answers a moment later: a change, a
 * drop (the pull throws) or the end. Reads of the collection, changes to the source, drops, ends
 * and a newer run of its module (which replaces it) come in every order; the waits before a
 * dropped connection opens again run on the clock.
 */
import {
	always,
	can,
	clock,
	eventually,
	model,
	net,
	notChecked,
	pick,
	random,
	reaches,
	state
} from 'anumana';
import type { NetRequest } from 'anumana';
import { defineRun } from '@ogygia/machine';
import { content } from '../../src/factory.ts';
import { COLLECTION, type Collection } from '../../src/collection-base.ts';
import type { Source, SourceRef } from '../../src/source.ts';

const PATH = '/app/src/lib/collection.server.ts';
/** Visits to running: a read after the collection was replaced starts the second. */
const MAX_VISITS = 2;
const MAX_EDITS = 1;
/** Drops and ends of the live connection. */
const MAX_FAULTS = 1;
const MAX_REFUSED = 1;
const DROPPED = 'content_live_source_failed';

type Status = 'open' | 'dropped' | 'ended' | 'closed' | 'taken';

/** A live iterator the collection subscribed, as the source sees it. */
interface Live {
	status: Status;
	/** a change came while no pull was out: the next pull answers it */
	dirty: boolean;
	/** a pull is out */
	pulled: boolean;
	/** its answer is on its way (a timer) */
	answering: boolean;
}

/** A full read of the source as it went out: the version it reads, the visit it went out in, and
 *  what it is: the read of a change the pull answered, a read again after a drop, or another. */
interface Read {
	ver: number;
	visit: number;
	kind: 'apply' | 'again' | 'full';
}

/** A read of the collection (`ready()`) and how it settled. */
interface Reader {
	visit: number;
	settled: 'no' | 'ok' | 'failed';
	/** failures of the source before it was made */
	fails_before: number;
}

/** The source the collection reads: a remote, and the live iterators it hands out. */
class Remote implements Source {
	readonly #world: CollectionWorld;
	#pulls: PromiseWithResolvers<IteratorResult<unknown>>[] = [];

	constructor(world: CollectionWorld) {
		this.#world = world;
	}

	async init(): Promise<void> {
		const res = await fetch('http://source.test/init');
		this.#world.new_step();
		if (!res.ok) return this.#refused(null);
		this.#world.inited();
	}

	async refs(): Promise<SourceRef[]> {
		const read = this.#world.reading();
		const res = await fetch(`http://source.test/refs?v=${read.ver}&kind=${read.kind}`);
		this.#world.new_step();
		if (!res.ok) return this.#refused(read);
		const v = Number(await res.text());
		this.#world.read_landed(read);
		return [{ id: 'entry', data: { version: v } }];
	}

	#refused(read: Read | null): never {
		this.#world.failed(read);
		throw new Error('the source is down');
	}

	async get(): Promise<null> {
		return null;
	}

	live(): AsyncIterable<unknown> {
		return { [Symbol.asyncIterator]: this.#iterator.bind(this) };
	}

	/** Answers the pull out on the live iterator `i`, with what the source has for it. */
	answer(i: number): void {
		const live = this.#world.seen.lives[i]!;
		const pull = this.#pulls[i]!;
		live.answering = false;
		if (!live.pulled) return;
		live.pulled = false;
		if (live.status === 'dropped') {
			live.status = 'taken';
			pull.reject(new Error('the connection dropped'));
		} else if (live.status === 'ended') {
			live.status = 'taken';
			pull.resolve({ done: true, value: undefined });
		} else if (live.dirty) {
			live.dirty = false;
			pull.resolve({ done: false, value: 1 });
		} else live.pulled = true;
	}

	#iterator(): AsyncIterator<unknown> {
		const i = this.#world.seen.lives.length;
		this.#world.seen.lives.push({ status: 'open', dirty: false, pulled: false, answering: false });
		this.#pulls.push(Promise.withResolvers());
		return { next: this.#next.bind(this, i), return: this.#return.bind(this, i) };
	}

	#next(i: number): Promise<IteratorResult<unknown>> {
		const live = this.#world.seen.lives[i]!;
		this.#pulls[i] = Promise.withResolvers();
		live.pulled = true;
		this.#world.due(i);
		return this.#pulls[i]!.promise;
	}

	async #return(i: number): Promise<IteratorResult<unknown>> {
		const live = this.#world.seen.lives[i]!;
		if (live.status !== 'taken') live.status = 'closed';
		if (live.pulled) this.#pulls[i]!.resolve({ done: true, value: undefined });
		live.pulled = false;
		return { done: true, value: undefined };
	}
}

/** The real collection, its source, its readers and what it said. */
class CollectionWorld {
	#remote = new Remote(this);
	#collection: Collection;
	seen = state({
		/** the module run that built it is the last one */
		running: false,
		visit: 0,
		/** the source's version */
		src: 1,
		edits: 0,
		faults: 0,
		/** source calls that failed */
		fails: 0,
		/** source calls the remote refused (it refuses one at most) */
		refused: 0,
		/** inits that returned */
		inits: 0,
		lives: [] as Live[],
		readers: [] as Reader[],
		/** `content_live_source_failed` said */
		said: 0,
		/** drops taken, and reads again that failed, while it followed its source */
		owed_said: 0,
		/** a drop was taken in this visit, and no read has landed since */
		reconnecting: false,
		/** this visit's start succeeded: a read of it was answered */
		started: false,
		/** a drop or an end reached the pull before this visit's start succeeded: its loop takes it
		 *  then */
		waiting: 'none' as 'none' | 'dropped' | 'ended',
		/** the live iterator of this visit ended */
		ended: false,
		/** said something other than `content_live_source_failed` */
		other_said: false,
		/** the catalog went back to an older version */
		went_back: false,
		/** In this step: a full read went out while it followed its source. */
		read_out: false,
		/** the version the catalog holds (0: none) */
		cat: 0,
		/** a change the pull answered is not in the catalog yet */
		change_pending: false,
		/** In this step: a dropped connection opened again and its read again landed. */
		reconnected: false,
		/** In this step: a change the pull answered was read into the catalog. */
		change_read: false
	});

	constructor() {
		net.serve(this.#answer.bind(this), { stateless: true, disable: ['late bodies'] });
		console.error = this.#said.bind(this);
		this.#collection = CollectionWorld.#build(this.#remote);
	}

	read(): void {
		this.new_step();
		if (!this.seen.running) {
			if (this.seen.visit >= MAX_VISITS) return;
			this.seen.visit++;
			this.seen.running = true;
			this.seen.reconnecting = false;
			this.seen.started = false;
			this.seen.waiting = 'none';
			this.seen.change_pending = false;
			this.seen.ended = false;
			void this.#watch();
		}
		const reader: Reader = { visit: this.seen.visit, settled: 'no', fails_before: this.seen.fails };
		this.seen.readers.push(reader);
		this.#collection
			.ready()
			.then(this.#settled.bind(this, reader, 'ok'), this.#settled.bind(this, reader, 'failed'));
	}

	replace(): void {
		this.new_step();
		if (!this.seen.running || this.seen.visit >= MAX_VISITS) return;
		this.seen.running = false;
		defineRun(PATH);
	}

	edit(): void {
		this.new_step();
		if (this.seen.edits >= MAX_EDITS) return;
		this.seen.edits++;
		this.seen.src++;
		const i = this.#current();
		const live = this.seen.lives[i];
		if (live?.status !== 'open') return;
		live.dirty = true;
		this.due(i);
	}

	drop(): void {
		this.#fault('dropped');
	}

	end(): void {
		this.#fault('ended');
	}

	/** An init that returned. */
	inited(): void {
		this.seen.inits++;
	}

	/** A call of the source failed (`read`: a full read, else init): a read again after a drop, in
	 *  the visit that follows its source, is said. */
	failed(read: Read | null): void {
		this.seen.fails++;
		if (read !== null && this.#again_now(read)) this.seen.owed_said++;
	}

	/** A full read landed: a read again ends the reconnecting. */
	read_landed(read: Read): void {
		if (!this.#again_now(read)) return;
		this.seen.reconnecting = false;
		this.seen.reconnected = true;
	}

	/** A full read goes out: the version it reads, and whether it reads a change the pull
	 *  answered. */
	reading(): Read {
		if (this.seen.running && !this.seen.ended) this.seen.read_out = true;
		const kind = this.seen.change_pending ? 'apply' : this.seen.reconnecting ? 'again' : 'full';
		return { ver: this.seen.src, visit: this.seen.visit, kind };
	}

	/** The pull out on iterator `i` has an answer to come: it comes at a later step. */
	due(i: number): void {
		const live = this.seen.lives[i]!;
		if (!live.pulled || live.answering) return;
		if (live.status === 'open' && !live.dirty) return;
		live.answering = true;
		setTimeout(this.#answer_pull.bind(this, i), 0);
	}

	runs_once(): boolean {
		return this.seen.inits <= 1;
	}

	never_kept(): boolean {
		return this.seen.readers.every(this.#failed_for_a_failure.bind(this));
	}

	subscribed_first(): boolean {
		return !this.seen.read_out || this.#subscribed();
	}

	drop_said(): boolean {
		return !this.seen.other_said && this.seen.said === this.seen.owed_said;
	}

	end_stops(): boolean {
		return !this.seen.running || !this.seen.ended || (!this.#retrying() && !this.#connected());
	}

	closes_on_replace(): boolean {
		return this.seen.running || (!this.#retrying() && !this.#connected());
	}

	never_back(): boolean {
		return !this.seen.went_back;
	}

	caught_up(): boolean {
		return !this.#followed() || this.seen.cat === this.seen.src;
	}

	reads_settled(): boolean {
		return this.seen.readers.every(CollectionWorld.#is_settled);
	}

	reconnected(): boolean {
		return this.seen.reconnected;
	}

	change_read(): boolean {
		return this.seen.change_read;
	}

	/** What a step said happened (the witnesses of `reaches`, a read gone out) says what happened in
	 *  this step only: the model's own actions and timers, and the source's answers, start a step. */
	new_step(): void {
		this.seen.read_out = false;
		this.seen.reconnected = false;
		this.seen.change_read = false;
	}

	#fault(status: 'dropped' | 'ended'): void {
		this.new_step();
		if (this.seen.faults >= MAX_FAULTS) return;
		const i = this.#current();
		const live = this.seen.lives[i];
		if (live?.status !== 'open' || live.dirty) return;
		this.seen.faults++;
		live.status = status;
		this.due(i);
	}

	#answer_pull(i: number): void {
		this.new_step();
		const live = this.seen.lives[i]!;
		const was = live.status;
		const change = live.dirty;
		this.#remote.answer(i);
		if (!this.seen.running || i !== this.#current()) return;
		if ((was === 'dropped' || was === 'ended') && live.status === 'taken') this.#fault_reached(was);
		if (was === 'open' && change && !live.dirty) this.seen.change_pending = true;
	}

	/** A drop or an end reached the pull: the visit's loop takes it once its start succeeded. */
	#fault_reached(fault: 'dropped' | 'ended'): void {
		if (this.seen.started) this.#fault_taken(fault);
		else this.seen.waiting = fault;
	}

	#fault_taken(fault: 'dropped' | 'ended'): void {
		this.seen.waiting = 'none';
		if (fault === 'ended') {
			this.seen.ended = true;
			return;
		}
		this.seen.owed_said++;
		this.seen.reconnecting = true;
	}

	/** `read` is a read again in the visit that follows its source now. */
	#again_now(read: Read): boolean {
		return read.kind === 'again' && this.seen.running && read.visit === this.seen.visit;
	}

	/** The newest live iterator: the one the source answers now. */
	#current(): number {
		return this.seen.lives.length - 1;
	}

	/** The live connection the source answers now is subscribed: open, or its drop or end not yet
	 *  taken. */
	#subscribed(): boolean {
		const live = this.seen.lives[this.#current()];
		if (live?.status === 'taken') return this.seen.waiting !== 'none';
		return live?.status === 'open' || live?.status === 'dropped' || live?.status === 'ended';
	}

	#connected(): boolean {
		const live = this.seen.lives[this.#current()];
		return live?.status === 'open' || live?.status === 'dropped';
	}

	/** A wait before the connection opens again is pending (the source's own answers wait 0 ms). */
	#retrying(): boolean {
		return clock.timers.some(CollectionWorld.#is_retry);
	}

	/** It follows its source: its module run is the last, the visit's start succeeded, and its live
	 *  iterator has not ended. */
	#followed(): boolean {
		return (
			this.seen.running &&
			!this.seen.ended &&
			this.seen.readers.some(this.#ok_this_visit.bind(this))
		);
	}

	#settled(reader: Reader, how: 'ok' | 'failed'): void {
		reader.settled = how;
		if (how !== 'ok' || !this.seen.running || this.seen.started) return;
		this.seen.started = true;
		if (this.seen.waiting !== 'none') this.#fault_taken(this.seen.waiting);
	}

	/** Follows the catalog: each version of it, as it changes. A replaced collection's watch ends,
	 *  so each visit watches again. */
	async #watch(): Promise<void> {
		for await (const _ of this.#collection.watchChanges()) this.#look();
	}

	/** Reads the catalog after a change to it. */
	#look(): void {
		const entries = this.#collection.snapshot();
		const cat = entries.length === 0 ? 0 : (entries[0]!.data as { version: number }).version;
		if (cat < this.seen.cat) this.seen.went_back = true;
		if (this.seen.change_pending && cat === this.seen.src) {
			this.seen.change_pending = false;
			this.seen.change_read = true;
		}
		this.seen.cat = cat;
	}

	#said(message: unknown): void {
		if (String(message).includes(DROPPED)) this.seen.said++;
		else this.seen.other_said = true;
	}

	#failed_for_a_failure(reader: Reader): boolean {
		return reader.settled !== 'failed' || this.seen.fails > reader.fails_before;
	}

	#ok_this_visit(reader: Reader): boolean {
		return reader.visit === this.seen.visit && reader.settled === 'ok';
	}

	static #build(remote: Remote): Collection {
		const handle = defineRun(PATH)(content.bind(undefined, { loader: remote }))();
		return (handle as unknown as Record<symbol, Collection>)[COLLECTION]!;
	}

	/** The remote's answer: it may refuse one call, never the read of a change (a change read that
	 *  fails is not modelled). */
	#answer(request: NetRequest): { status: number; body: string } {
		const body = request.query['v'] ?? '';
		if (request.query['kind'] === 'apply' || this.seen.refused >= MAX_REFUSED)
			return { status: 200, body };
		if (pick('answers', 'refuses') === 'answers') return { status: 200, body };
		this.seen.refused++;
		return { status: 503, body: '' };
	}

	/** The waits before a connection opens again; the source's own answers wait 1 ms. */
	static #is_retry(this: void, timer: { delay: number }): boolean {
		return timer.delay > 1;
	}

	static #is_settled(this: void, reader: Reader): boolean {
		return reader.settled !== 'no';
	}
}

function setup(): void {
	random(0.5);
	const w = new CollectionWorld();
	can('the app reads the collection', w.read.bind(w));
	can('a newer run of its module replaces it', w.replace.bind(w));
	can('the source changes', w.edit.bind(w));
	can('the live connection drops', w.drop.bind(w), { by: 'world' });
	can('the live iterable ends', w.end.bind(w), { by: 'world' });
	always('the source’s init returns at most once', w.runs_once.bind(w));
	always(
		'a failed start is not kept: a read fails only for a failure of the source',
		w.never_kept.bind(w)
	);
	always('a first read that follows its source goes out subscribed', w.subscribed_first.bind(w));
	always(
		'each drop, and each read again that failed, is said with content_live_source_failed',
		w.drop_said.bind(w)
	);
	always(
		'once its iterable ended, no wait to open again and no connection is open',
		w.end_stops.bind(w)
	);
	always(
		'a replaced collection holds no connection and no wait to open again',
		w.closes_on_replace.bind(w)
	);
	always('the catalog never goes back to an older version of the source', w.never_back.bind(w));
	eventually('a collection that follows its source catches up with it', w.caught_up.bind(w));
	eventually('every read is answered', w.reads_settled.bind(w));
	reaches('a dropped connection opens again and its read again lands', w.reconnected.bind(w));
	reaches('a change the live connection brought is read into the catalog', w.change_read.bind(w));
	notChecked(
		'a change read that fails, changes by id (`get` per id), entries a schema refuses, a `live()` that throws as it is called',
		'readers joining a start in flight more than one at a time, the graph, relations and backlinks, a source with no `live()`',
		'the backoff’s growing waits: one wait stands for each (one drop per run)',
		`more than ${MAX_VISITS} visits, ${MAX_EDITS} change, ${MAX_FAULTS} drop or end, or ${MAX_REFUSED} failed request in one run`
	);
}

model('content collection', { steps: 8 }, setup);
