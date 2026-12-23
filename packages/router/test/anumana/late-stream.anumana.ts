/**
 * LateStream (internal/formal/designs/LateStream.tla, promises/LateStreamPromise.tla) on the real
 * `stream_document`, `until_drained`, `merge_chunks`, `page_slot_chunks`, `late_region_chunks` and
 * `own_page` (src/stream.ts), composed as router.ts composes them for a GET page with a page
 * generator and late regions.
 *
 * The page generator is the model's: its first yield is taken before the stream starts (as router.ts
 * takes it into the shell), and each later chunk is made on a timer: it yields (at most
 * `MAX_YIELDS`), returns, throws, or hangs (never settles). It counts the chunks it began, and those
 * it began after the stream stopped, and notes when its `finally` ran. Each late region's promise
 * settles on a timer too: with its html, with html that registers the first free region while it
 * streams (as a
 * `<Region of={promise}>` inside it registers with the request's late regions), rejected, with a
 * value that cannot bake (a number: `bake_yield` refuses it), or never. The request is a scope of
 * the model's, closed when the request ends; the visitor leaving is a cancel of the body. The model
 * reads the body as it is written, to its end or its error.
 */
import { always, can, eventually, model, notChecked, pick, reaches, setting, state } from 'anumana';
import { scope, type Scope } from '@ogygia/machine';
import {
	late_region_chunks,
	merge_chunks,
	own_page,
	page_slot_chunks,
	PAGE_SLOT_ID,
	stream_document,
	until_drained
} from '../../src/stream.ts';

const DOC = '<html><head></head><body><main></main></body></html>';
const TAIL = '</body></html>';
const LATE_RE = /^<template data-og-late="([^"]+)">([\s\S]*)<\/template>$/;
const MAX_YIELDS = 1;
const MAX_REGIONS = 2;
const NEVER = new Promise<never>(never_settles);

/** `idle`: the page was not asked for yet. */
type Stream = 'idle' | 'streaming' | 'closed' | 'left' | 'ended';
/** The page generator: making its next chunk, hung, returned, threw (while streaming, or after the
 *  stream stopped: `fell`), or ended by the stream (its `finally` ran at a yield). */
type PagePhase = 'running' | 'hung' | 'done' | 'threw' | 'fell' | 'ended';
type RegionPhase = 'none' | 'pending' | 'hung' | 'resolved' | 'rejected' | 'unbaked';
type Slot = 'none' | 'html' | 'card';

interface Region {
	phase: RegionPhase;
	/** What its slot was sent. */
	slot: Slot;
}

interface Late {
	id: string;
	promise: Promise<unknown>;
}

function never_settles(): void {}

function region_html(r: number): string {
	return `<p>region ${r}</p>`;
}

function page_html(k: number): string {
	return `<p>page ${k}</p>`;
}

/** One streamed page: its generator, its late regions, its request and the body's reader. */
class LateStreamWorld {
	/** The request: closed when it ends. */
	readonly #request: Scope = scope();
	/** Owns the timers the page's chunks and the regions' promises settle on. */
	readonly #owner: Scope = scope();
	/** Registered regions not yet taken. */
	#registered: Late[] = [];
	readonly #settle = new Map<number, PromiseWithResolvers<unknown>>();
	#reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
	readonly #decoder = new TextDecoder();
	seen = state({
		stream: 'idle' as Stream,
		/** The body is open to a reader. */
		open: true,
		tail: false,
		page: 'running' as PagePhase,
		/** Chunks the page began, and those it began after the stream stopped. */
		began: 0,
		began_after_stop: 0,
		yields: 0,
		/** Page chunks the body carried, and whether it carried the page slot's card. */
		page_chunks: 0,
		page_card: false,
		regions: [] as Region[],
		/** Chunks the body carried after the stream stopped, and what it carried no rule knows. */
		after_stop: 0,
		unknown: [] as string[],
		/** `late_region_failed` said. */
		said: 0
	});

	readonly #initial: number;

	constructor() {
		this.#initial = setting('regions registered before the stream starts', [1, 2]);
		for (let r = 1; r <= MAX_REGIONS; r++) this.seen.regions.push({ phase: 'none', slot: 'none' });
		console.warn = this.#warned.bind(this);
	}

	/** The page is asked for, once: its regions register and the stream starts. */
	async start(): Promise<void> {
		if (this.seen.stream !== 'idle') return;
		this.seen.stream = 'streaming';
		for (let r = 1; r <= this.#initial; r++) this.#register(r);
		await this.#start();
	}

	/** The visitor leaves: the body is cancelled. */
	leaves(): void {
		if (this.seen.stream !== 'streaming') return;
		this.seen.stream = 'left';
		this.seen.open = false;
		void this.#reader?.cancel();
	}

	/** The request ends. */
	request_ends(): void {
		if (this.seen.stream !== 'streaming') return;
		this.seen.stream = 'ended';
		this.#request.close();
	}

	ends_with_request(): boolean {
		return this.seen.stream !== 'ended' || !this.seen.open;
	}

	nothing_after_end(): boolean {
		return this.seen.after_stop === 0;
	}

	not_asked_after(): boolean {
		return this.seen.began_after_stop === 0;
	}

	carded(): boolean {
		return this.seen.page !== 'threw' || this.seen.page_card;
	}

	own_part(): boolean {
		return this.seen.regions.every(LateStreamWorld.#own_part);
	}

	drained(): boolean {
		return this.seen.stream !== 'closed' || !this.seen.regions.some(LateStreamWorld.#unfilled);
	}

	tail_last(): boolean {
		return (this.seen.stream === 'closed') === this.seen.tail;
	}

	carried_known(): boolean {
		return this.seen.unknown.length === 0;
	}

	said_once(): boolean {
		const page = this.seen.page_card || this.seen.page === 'fell' ? 1 : 0;
		return this.seen.said === page + this.seen.regions.filter(LateStreamWorld.#failed).length;
	}

	page_owed(): boolean {
		const stopped = this.seen.stream === 'left' || this.seen.stream === 'ended';
		return !stopped || this.seen.page !== 'running';
	}

	closed(): boolean {
		return this.seen.stream === 'closed' && this.seen.regions.every(LateStreamWorld.#streamed);
	}

	nested_streamed(): boolean {
		return (
			this.seen.regions[MAX_REGIONS - 1]!.slot === 'html' && this.seen.regions[0]!.slot === 'html'
		);
	}

	page_ended_after_stop(): boolean {
		return this.seen.stream === 'left' && this.seen.page === 'ended';
	}

	async #start(): Promise<void> {
		const gen = this.#page();
		await gen.next();
		const first = this.#take();
		const chunks = merge_chunks(
			page_slot_chunks(own_page(gen, this.#request)),
			late_region_chunks(first ?? [])
		);
		const res = stream_document(
			DOC,
			new Response(''),
			until_drained(chunks, this.#take.bind(this)),
			PAGE_SLOT_ID,
			this.#request
		);
		this.#reader = res.body!.getReader();
		await this.#read(this.#reader);
	}

	/** Reads the body to its end or its error. */
	async #read(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
		for (let i = 0; ; i++) {
			const n = await reader.read().catch(LateStreamWorld.#ended);
			if (n.done) break;
			if (this.seen.stream !== 'streaming') this.seen.after_stop++;
			if (i > 0) this.#carried(this.#decoder.decode(n.value));
		}
		this.seen.open = false;
		if (this.seen.stream === 'streaming') this.seen.stream = 'closed';
	}

	/** A chunk the body carried, by what it is. */
	#carried(chunk: string): void {
		if (chunk === TAIL) return void (this.seen.tail = true);
		const m = LATE_RE.exec(chunk);
		const card = m?.[2]!.includes('data-og-late-error') === true;
		if (m?.[1] === PAGE_SLOT_ID && card) return void (this.seen.page_card = true);
		if (m?.[1] === PAGE_SLOT_ID && m[2] === page_html(this.seen.page_chunks + 1)) {
			this.seen.page_chunks++;
			return;
		}
		const r =
			m === null
				? -1
				: this.seen.regions.findIndex(LateStreamWorld.#slot_of.bind(undefined, m[1]!));
		const region = this.seen.regions[r];
		if (region === undefined || region.slot !== 'none') return void this.seen.unknown.push(chunk);
		if (card) region.slot = 'card';
		else if (m![2] === region_html(r + 1)) region.slot = 'html';
		else this.seen.unknown.push(chunk);
	}

	async *#page(): AsyncGenerator<unknown> {
		try {
			yield page_html(0);
			for (let k = 1; ; k++) {
				this.seen.began++;
				if (this.seen.stream !== 'streaming') this.seen.began_after_stop++;
				await new Promise<void>(this.#later.bind(this));
				const how =
					this.seen.yields < MAX_YIELDS
						? pick('yield', 'done', 'throw', 'hangs')
						: pick('done', 'throw', 'hangs');
				if (how === 'hangs') {
					this.seen.page = 'hung';
					await NEVER;
				}
				if (how === 'done') return void (this.seen.page = 'done');
				if (how === 'throw') {
					this.seen.page = this.seen.stream === 'streaming' ? 'threw' : 'fell';
					throw new Error('the page failed');
				}
				this.seen.yields++;
				yield page_html(k);
			}
		} finally {
			if (this.seen.page === 'running') this.seen.page = 'ended';
		}
	}

	/** Region `r` registers: its promise settles on a timer. */
	#register(r: number): void {
		const settle = Promise.withResolvers<unknown>();
		this.#settle.set(r, settle);
		this.seen.regions[r - 1]!.phase = 'pending';
		this.#registered.push({ id: `r${r}`, promise: settle.promise });
		this.#owner.timeout(this.#settles.bind(this, r), 1);
	}

	#settles(r: number): void {
		// (once the stream stopped, its html is never rendered, so nothing inside it registers)
		const free = this.seen.regions.findIndex(LateStreamWorld.#free);
		const how =
			free === -1 || this.seen.stream !== 'streaming'
				? pick('html', 'reject', 'unbaked', 'hangs')
				: pick('html', 'nest', 'reject', 'unbaked', 'hangs');
		const region = this.seen.regions[r - 1]!;
		const settle = this.#settle.get(r)!;
		if (how === 'hangs') return void (region.phase = 'hung');
		this.#settle.delete(r);
		if (how === 'reject') {
			region.phase = 'rejected';
			return settle.reject(new Error(`region ${r} failed`));
		}
		if (how === 'unbaked') {
			region.phase = 'unbaked';
			return settle.resolve(42);
		}
		region.phase = 'resolved';
		if (how === 'nest') this.#register(free + 1);
		settle.resolve(region_html(r));
	}

	/** The request's late regions, taken: each once. */
	#take(): Late[] | null {
		const more = this.#registered;
		this.#registered = [];
		return more.length ? more : null;
	}

	#later(resolve: () => void): void {
		this.#owner.timeout(resolve, 1);
	}

	#warned(...args: unknown[]): void {
		if (String(args[0]).includes('late_region_failed')) this.seen.said++;
	}

	static #ended(this: void): ReadableStreamReadDoneResult<Uint8Array> {
		return { done: true, value: undefined };
	}

	static #slot_of(this: void, id: string, _: Region, i: number): boolean {
		return id === `r${i + 1}`;
	}

	static #free(this: void, region: Region): boolean {
		return region.phase === 'none';
	}

	static #own_part(this: void, region: Region): boolean {
		if (region.slot === 'html') return region.phase === 'resolved';
		if (region.slot === 'card') return region.phase === 'rejected' || region.phase === 'unbaked';
		return true;
	}

	static #unfilled(this: void, region: Region): boolean {
		return region.phase !== 'none' && region.slot === 'none';
	}

	static #failed(this: void, region: Region): boolean {
		return region.phase === 'rejected' || region.phase === 'unbaked';
	}

	static #streamed(this: void, region: Region): boolean {
		return region.phase === 'none' || region.slot !== 'none';
	}
}

function setup(): void {
	const w = new LateStreamWorld();
	can('the page is asked for', w.start.bind(w), { by: 'world' });
	can('the visitor leaves', w.leaves.bind(w));
	can('the request ends', w.request_ends.bind(w));
	always('a request that ended leaves no body open', w.ends_with_request.bind(w));
	always('nothing is written after the stream stopped', w.nothing_after_end.bind(w));
	always('the page is asked for no chunk after the stream stopped', w.not_asked_after.bind(w));
	always('a page that throws while it streams puts its card in the page slot', w.carded.bind(w));
	always(
		'a slot shows its own part: html for a region that resolved, the card for one that failed',
		w.own_part.bind(w)
	);
	always('the stream closes with no registered slot unfilled', w.drained.bind(w));
	always('the tail goes out exactly when the stream closes', w.tail_last.bind(w));
	always('the body carries only the shell, the parts and the tail', w.carried_known.bind(w));
	always(
		"each failure is said once: the page's, and each region's that rejected or could not bake",
		w.said_once.bind(w)
	);
	eventually('a page making a chunk when the stream stopped is ended', w.page_owed.bind(w));
	reaches('the stream closes with every part', w.closed.bind(w));
	reaches('a region registered inside a late region streams', w.nested_streamed.bind(w));
	reaches('the visitor leaves and the page is ended at its yield', w.page_ended_after_stop.bind(w));
	notChecked(
		'a page with no generator or no late region, a page chunk that registers a region, the bytes of the shell and the tail',
		'what an error card says, a page yield that fails to bake, a source whose cleanup throws, status and headers',
		'a region that settles before the stream starts, a page that fails before it, backpressure',
		'a write the stopped body refuses (the rig spies on enqueue; the host’s streams are loaded as they are): a throw nothing handles fails the run',
		`more than ${MAX_YIELDS} page yield after the first, or ${MAX_REGIONS} regions`
	);
}

model('late stream', { steps: 14 }, setup);
