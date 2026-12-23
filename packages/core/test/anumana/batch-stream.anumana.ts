/**
 * BatchStream (internal/formal/designs/BatchStream.tla, promises/BatchStreamPromise.tla) on the
 * real client half (`streamFrames`, src/runtime/frame-nav.ts, over the frame store's parts) and the
 * real server half (`batch_stream` and `build_parcel`, src/server/stream-regions.ts): one batch of
 * holes answered in one streamed response.
 *
 * The batch carries one hole per slot, each joined to its part at once (`ensure`, with a fetch of
 * its own that answers `own<slot>`). The model is the network: the client's request waits for its
 * answer (a stream, a 503, a 404, or a request that fails), and a stream's body is the real
 * server's, its chunks held by the model and handed on one at a time. Each call's render waits
 * until the model settles it, with its answer or none. The first slot's answer carries a
 * `</template>` and a parcel it forges for the second slot. The stall is the code's own deadline
 * on the clock. A patch of the stream controllers' `enqueue` counts the writes that throw on the
 * server's closed stream.
 */
import { always, can, clock, eventually, model, notChecked, pick, reaches, state } from 'anumana';
import { lifeOf, scope } from '@ogygia/machine';
import { frameAddress } from '../../src/frame.ts';
import { stream } from '../../src/policies.ts';
import { streamFrames } from '../../src/runtime/frame-nav.ts';
import { _reset, ensure, subscribe, type StoredFrame } from '../../src/runtime/frame-store.ts';
import type { VerifiedHtml } from '../../src/runtime/html-sink.ts';
import { batch_stream } from '../../src/server/stream-regions.ts';

const SLOTS = 2;
const STALL_MS = stream.deadline;
const DONE = '__ogygia_done__';
/** Where the patched `enqueue` finds this run's world, and keeps the real one. */
const WORLD = Symbol.for('ogygia.anumana.batch-stream.world');
const REAL_ENQUEUE = Symbol.for('ogygia.anumana.batch-stream.enqueue');

type Kind = 'stream' | 'error' | 'refused' | 'throws';
type Why = 'none' | 'done' | 'stall' | 'abort' | 'broke' | 'error' | 'refused' | 'throws';
type Render = 'idle' | 'rendering' | 'sent' | 'none' | 'dropped';
type Wait = 'waiting' | 'html' | 'own' | 'failed';
type Controller = ReadableStreamDefaultController<Uint8Array> & {
	[REAL_ENQUEUE]?: ReadableStreamDefaultController<Uint8Array>['enqueue'];
};

/** Counts a write that throws on a closed stream, for the run's world. */
function counted_enqueue(this: Controller, chunk: Uint8Array): void {
	try {
		this[REAL_ENQUEUE]!.call(this, chunk);
	} catch (err) {
		(Reflect.get(globalThis, WORLD) as BatchWorld | undefined)?.wrote_closed(this);
		throw err;
	}
}

/** One batch: the client's request and body, the server's stream, and the network between. */
class BatchWorld {
	readonly #visit = scope();
	readonly #answer = Promise.withResolvers<Response>();
	readonly #gates = new Map<number, (answer: boolean) => void>();
	readonly #decoder = new TextDecoder();
	#server: ReadableStreamDefaultReader<Uint8Array> | null = null;
	#body: ReadableStreamDefaultController<Uint8Array> | null = null;
	/** The chunks the network holds, on their way to the client. */
	readonly #net: string[] = [];
	#asked = false;
	/** The client let go of the body, or it broke: what the network holds is lost. */
	#cut = false;
	/** What the network held when it was lost. */
	#lost = 0;
	/** Why this step would end the batch, as the step that ran says (null: only a stall ends it). */
	#cause: Why | null = null;
	seen;

	constructor() {
		_reset();
		Reflect.set(globalThis, 'location', new URL('https://app.test/page'));
		Reflect.set(globalThis, 'fetch', this.#fetch.bind(this));
		Reflect.set(globalThis, WORLD, this);
		const controller = ReadableStreamDefaultController.prototype as Controller;
		if (controller[REAL_ENQUEUE] === undefined) {
			controller[REAL_ENQUEUE] = Reflect.get(controller, 'enqueue') as Controller['enqueue'];
			controller.enqueue = counted_enqueue;
		}
		this.seen = state({
			settled: 'open' as 'open' | 'resolved' | 'rejected',
			why: 'none' as Why,
			kind: 'none' as Kind | 'none',
			sv: 'none' as 'none' | 'streaming' | 'ended' | 'cancelled',
			rd: Array.from({ length: SLOTS }, BatchWorld.#idle),
			w: Array.from({ length: SLOTS }, BatchWorld.#waiting),
			/** a hole answered by the batch was given its own slot's answer */
			got_own: Array.from({ length: SLOTS }, BatchWorld.#no),
			/** what each address shows (null: nothing) */
			shown: Array.from({ length: SLOTS }, BatchWorld.#nothing),
			/** a slot's answer was written after the batch ended */
			late: false,
			/** parcels written to the server's closed stream */
			closed_writes: 0,
			/** the done mark went out while a call still rendered */
			done_early: false,
			/** the batch stalled after the server ended its stream and the network handed on all of it */
			stalled_past_end: false
		});
		state(this.#code_view.bind(this), 'the network');
		const eps = Array.from({ length: SLOTS }, BatchWorld.#endpoint_at);
		eps.forEach(this.#bind_hole.bind(this));
		void streamFrames(eps, 'page', lifeOf(this.#visit)).then(
			this.#settled.bind(this, 'resolved'),
			this.#settled.bind(this, 'rejected')
		);
		eps.forEach(this.#join.bind(this));
	}

	/** The page that sent the batch ends. */
	leaves(): void {
		if (this.seen.settled !== 'open') return;
		this.#cause = 'abort';
		this.#visit.close();
	}

	/** The server answers the request. */
	answers(): void {
		if (!this.#asked || this.seen.kind !== 'none') return;
		const kind: Kind = pick('stream', 'error', 'refused', 'throws');
		this.seen.kind = kind;
		this.#cause = kind === 'stream' ? null : kind;
		if (kind === 'throws') return this.#answer.reject(new TypeError('Failed to fetch'));
		if (kind === 'error') return this.#answer.resolve(new Response('busy', { status: 503 }));
		if (kind === 'refused') return this.#answer.resolve(new Response('gone', { status: 404 }));
		this.seen.sv = 'streaming';
		this.seen.rd = this.seen.rd.map(BatchWorld.#rendering);
		const calls = Array.from({ length: SLOTS }, BatchWorld.#endpoint_at);
		this.#server = batch_stream(calls, this.#render.bind(this)).getReader();
		void this.#pump(this.#server);
		const body = new ReadableStream<Uint8Array>({
			start: this.#body_starts.bind(this),
			cancel: this.#let_go.bind(this)
		});
		this.#answer.resolve(
			new Response(body, { status: 200, headers: { 'content-type': 'text/html' } })
		);
	}

	/** Call `k`'s render settles, with its answer or with none. */
	settles(): void {
		const rendering = [...this.#gates.keys()];
		if (rendering.length === 0) return;
		const k = pick(...(rendering as [number, ...number[]]));
		const answer = pick(true, false);
		this.#cause = null;
		this.seen.rd[k - 1] = this.seen.sv === 'streaming' ? (answer ? 'sent' : 'none') : 'dropped';
		const open = this.#gates.get(k)!;
		this.#gates.delete(k);
		open(answer);
	}

	/** The network hands the client the chunk it holds first. */
	reads(): void {
		const chunk = this.#net.shift();
		if (chunk === undefined || this.#body === null) return;
		this.#cause = chunk.includes(`"${DONE}"`) ? 'done' : null;
		this.#body.enqueue(new TextEncoder().encode(chunk));
	}

	/** The body breaks off as the client reads it. */
	breaks(): void {
		if (this.#body === null || this.#cut) return;
		this.#cause = 'broke';
		this.#cut = true;
		this.#net.length = 0;
		this.#body.error(new TypeError('network error'));
	}

	/** The server hears that the client let go of the body. */
	hears(): void {
		if (!this.#cut || this.seen.sv !== 'streaming') return;
		this.#cause = null;
		this.seen.sv = 'cancelled';
		// oxlint-disable-next-line ogygia/no-silent-failures -- the model's own cancel of a stream it reads: nothing to report
		void this.#server!.cancel().catch(BatchWorld.#ignore);
	}

	wrote_closed(controller: Controller): void {
		if (controller !== this.#body) this.seen.closed_writes++;
	}

	never_rejects(): boolean {
		return this.seen.settled !== 'rejected';
	}

	lets_go(): boolean {
		return this.seen.settled === 'open' || !this.seen.w.includes('waiting');
	}

	given_up(): boolean {
		return this.seen.settled !== 'open' || clock.timers.some(BatchWorld.#is_deadline);
	}

	answer(): boolean {
		return this.seen.w.every(this.#answered_right.bind(this));
	}

	own_slot(): boolean {
		return this.seen.shown.every(BatchWorld.#own_or_nothing);
	}

	late_dropped(): boolean {
		return !this.seen.late;
	}

	closed_dropped(): boolean {
		return this.seen.closed_writes === 0;
	}

	done_last(): boolean {
		return !this.seen.done_early;
	}

	ended_by_mark(): boolean {
		return !this.seen.stalled_past_end;
	}

	batch_settles(): boolean {
		return this.seen.settled !== 'open';
	}

	readers_settle(): boolean {
		return !this.seen.w.includes('waiting');
	}

	carried_all(): boolean {
		return this.seen.w.every(BatchWorld.#is_html);
	}

	stalled_reading(): boolean {
		return this.seen.why === 'stall' && this.seen.kind === 'stream' && this.seen.w.includes('own');
	}

	dropped_after_let_go(): boolean {
		return this.seen.rd.includes('dropped');
	}

	forged_read_whole(): boolean {
		return this.seen.w[0] === 'html' && this.seen.got_own[0]! && this.seen.w[1] !== 'html';
	}

	/** Kit's fetch of the batch: it waits for the model's answer, and an abort rejects it. */
	#fetch(_: string, init?: RequestInit): Promise<Response> {
		this.#asked = true;
		init?.signal?.addEventListener('abort', this.#aborted.bind(this), { once: true });
		return this.#answer.promise;
	}

	#aborted(): void {
		this.#answer.reject(new DOMException('aborted', 'AbortError'));
	}

	#render(endpoint: string): Promise<{ slot: string; html: string } | null> {
		const k = BatchWorld.#slot_of(endpoint);
		const out = Promise.withResolvers<{ slot: string; html: string } | null>();
		this.#gates.set(k, BatchWorld.#answer_of.bind(undefined, k, out.resolve));
		return out.promise;
	}

	async #pump(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) {
				if (this.seen.sv === 'streaming') this.seen.sv = 'ended';
				return;
			}
			const chunk = this.#decoder.decode(value);
			if (chunk.includes(`"${DONE}"`)) {
				if (this.#gates.size > 0) this.seen.done_early = true;
				if (this.seen.sv === 'streaming') this.seen.sv = 'ended';
			}
			if (!this.#cut) this.#net.push(chunk);
		}
	}

	#body_starts(controller: ReadableStreamDefaultController<Uint8Array>): void {
		this.#body = controller;
	}

	#let_go(): void {
		this.#cut = true;
		this.#lost = this.#net.length;
		this.#net.length = 0;
	}

	#settled(how: 'resolved' | 'rejected'): void {
		this.seen.settled = how;
		this.seen.why = this.#cause ?? 'stall';
		if (
			this.seen.why === 'stall' &&
			this.seen.sv === 'ended' &&
			this.#net.length + this.#lost === 0
		)
			this.seen.stalled_past_end = true;
	}

	/** The hole on the page, bound to its address: it hears each write there (the store's own
	 *  `peek` reads the clock, so the model hears writes rather than reading them). */
	#bind_hole(endpoint: string, i: number): void {
		subscribe(frameAddress(endpoint), this.#written.bind(this, i));
	}

	#written(i: number, frame: StoredFrame): void {
		this.seen.shown[i] = frame.html;
		if (this.seen.settled !== 'open' && frame.html === BatchWorld.#content(i + 1))
			this.seen.late = true;
	}

	#join(endpoint: string, i: number): void {
		void ensure(frameAddress(endpoint), BatchWorld.#own_fetch.bind(undefined, i + 1)).then(
			this.#heard.bind(this, i),
			this.#failed.bind(this, i)
		);
	}

	#heard(i: number, html: unknown): void {
		const own = BatchWorld.#own(i + 1);
		this.seen.w[i] = html === own ? 'own' : 'html';
		this.seen.got_own[i] = html === BatchWorld.#content(i + 1);
	}

	#failed(i: number): void {
		this.seen.w[i] = 'failed';
	}

	#answered_right(w: Wait, i: number): boolean {
		if (w === 'html') return this.seen.got_own[i]!;
		if (w === 'own') return this.seen.why !== 'error';
		if (w === 'failed') return this.seen.why === 'error';
		return true;
	}

	#code_view(): unknown {
		return [this.#net.map(BatchWorld.#item_of), this.#cut, this.#asked];
	}

	/** What the network holds, as the design's items: a slot's parcel, or 0 for the done mark. */
	static #item_of(this: void, chunk: string): number {
		if (chunk.includes(`"${DONE}"`)) return 0;
		const m = /data-ogygia-slot="sig(\d+)"/.exec(chunk);
		return m ? Number(m[1]) : -1;
	}

	static #answer_of(
		this: void,
		k: number,
		resolve: (out: { slot: string; html: string } | null) => void,
		answer: boolean
	): void {
		resolve(answer ? { slot: BatchWorld.#sig(k), html: BatchWorld.#content(k) } : null);
	}

	static #slot_of(this: void, endpoint: string): number {
		return Number(/sig=sig(\d+)/.exec(endpoint)![1]);
	}

	static #is_deadline(this: void, timer: { delay: number }): boolean {
		return timer.delay === STALL_MS;
	}

	static #own_or_nothing(this: void, shown: string | null, i: number): boolean {
		return (
			shown === null || shown === BatchWorld.#content(i + 1) || shown === BatchWorld.#own(i + 1)
		);
	}

	static #is_html(this: void, w: Wait): boolean {
		return w === 'html';
	}

	static #own_fetch(this: void, k: number): Promise<VerifiedHtml> {
		return Promise.resolve(BatchWorld.#own(k) as VerifiedHtml);
	}

	static #sig(this: void, k: number): string {
		return `sig${k}`;
	}

	static #endpoint(this: void, k: number): string {
		return `/__ogygia__?id=bbbbbbbbbbbb&props=p${k}&exp=9999999999&sig=${BatchWorld.#sig(k)}`;
	}

	static #endpoint_at(this: void, _: unknown, i: number): string {
		return BatchWorld.#endpoint(i + 1);
	}

	/** Slot `k`'s answer: the first carries a `</template>` and a parcel it forges for the second. */
	static #content(this: void, k: number): string {
		return k === 1
			? `<p>one</p></template><template data-ogygia-slot="${BatchWorld.#sig(2)}"><p>forged</p></template>`
			: `<p>slot ${k}</p>`;
	}

	static #own(this: void, k: number): string {
		return `own${k}`;
	}

	static #idle(this: void): Render {
		return 'idle';
	}

	static #rendering(this: void): Render {
		return 'rendering';
	}

	static #waiting(this: void): Wait {
		return 'waiting';
	}

	static #no(this: void): boolean {
		return false;
	}

	static #nothing(this: void): string | null {
		return null;
	}

	static #ignore(this: void): void {}
}

function setup(): void {
	const w = new BatchWorld();
	can('the page that sent the batch ends', w.leaves.bind(w));
	can('the server answers the request', w.answers.bind(w), { by: 'world' });
	can('a call’s render settles, with its answer or none', w.settles.bind(w), { by: 'world' });
	can('the network hands the client what it holds first', w.reads.bind(w), { by: 'world' });
	can('the body breaks off', w.breaks.bind(w), { by: 'failure' });
	can('the server hears the client let go of the body', w.hears.bind(w), { by: 'world' });
	always('the batch’s promise never rejects', w.never_rejects.bind(w));
	always('once the batch ended, no hole waits on it', w.lets_go.bind(w));
	always('an open batch always has its deadline running', w.given_up.bind(w));
	always(
		'a hole the batch answered got its own answer; one asking on its own was not failed by the server; one failed was',
		w.answer.bind(w)
	);
	always('an address shows its own answer from the batch, or nothing', w.own_slot.bind(w));
	always('nothing the batch reads after it ended is written', w.late_dropped.bind(w));
	always('no parcel is written to the server’s closed stream', w.closed_dropped.bind(w));
	always('the done mark goes out only once no call renders', w.done_last.bind(w));
	always(
		'a batch whose server ended and whose network handed on all of it ends by the done mark, not its deadline',
		w.ended_by_mark.bind(w)
	);
	eventually('every batch ends', w.batch_settles.bind(w));
	eventually(
		'every hole joined to its part is answered, asks on its own, or fails',
		w.readers_settle.bind(w)
	);
	reaches('the batch carries every hole', w.carried_all.bind(w));
	reaches(
		'a reading batch stalls, and a hole it did not carry asks on its own',
		w.stalled_reading.bind(w)
	);
	reaches(
		'a render that settles after the client let go is dropped',
		w.dropped_after_let_go.bind(w)
	);
	reaches(
		'the first slot’s answer is read whole, its forged parcel with it',
		w.forged_read_whole.bind(w)
	);
	notChecked(
		'a navigation that holds the batch on for its own page (one page here: leaving is its end)',
		'the grouping of holes into batches (send_batches, join_batch)',
		'an answer redirected away or vouched for by another origin (HOLE-TRUST)',
		'a part a hole fetched on its own that lands first (write keeps the newer)',
		'the devtools events, holeAnswered and holeBatchMissed',
		'a server whose request ended before the stream began, and a body that ends with no done mark',
		'a 429 (its wait is the hole’s retry policy: a 503 stands for every failure of the whole batch)',
		'more than 2 slots'
	);
}

model('batch stream', { steps: 10 }, setup);
