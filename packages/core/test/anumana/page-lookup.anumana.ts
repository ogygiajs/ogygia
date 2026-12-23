/**
 * PageLookup (internal/formal/designs/PageLookup.tla, promises/PageLookupPromise.tla) on a
 * process's real page lookups (`Lookups.look_up`, its waiter, `settle` and the write-off, in
 * src/server/render-page.ts, with `lookup_opened`, `answering_lookup` and `lookup_fetched` of
 * page-facts.ts): renders outside their page ask for it, each a hole request of its own for a page
 * of its own, as the islands endpoint asks. Kit's fetch is the model's, as Kit's own data request
 * runs it: ogygia's handle answers it (`answering_lookup`) with the upstream's answer, and an abort
 * rejects the fetch at once while the answer runs on.
 *
 * Renders ask, their requests end, and page loads end (with Kit data, or a 503) in every order;
 * each lookup's deadline and each load's write-off are the code's own timers on the clock. Loads
 * ending and requests ending are user actions, so `eventually` assumes nothing of them: only that
 * time passes (the design's fairness on its timers alone).
 *
 * The code's cap is `PAGE_LOOKUPS_AT_ONCE` places, more than the model's lookups can fill: the
 * process starts (the first step: a lookup mints its id with `crypto.randomUUID`, which the setup
 * may not call) with all but `places` of them held by loads of lookups that gave up and never end
 * (the rig's trick). Their write-offs are timers like any other, so once one comes a place frees,
 * and the rules count every place. The lookups are alike but for their pages, so the next to ask
 * is always the first idle one.
 */
import {
	always,
	can,
	eventually,
	model,
	notChecked,
	pick,
	random,
	reaches,
	setting,
	state
} from 'anumana';
import * as devalue from 'devalue';
import type { RequestEvent } from '@sveltejs/kit';
import { configure_islands_endpoint } from '../../src/server/endpoint.ts';
import { answering_lookup, PAGE_LOOKUP_ID_HEADER } from '../../src/server/page-facts.ts';
import {
	PAGE_LOOKUPS_AT_ONCE,
	prepare_render_page,
	reset_page_lookups
} from '../../src/server/render-page.ts';
import { end_request_scope, request_scope } from '../../src/plugin/request-scope.ts';

const WRITTEN_OFF = 'outside_page_lookup_written_off';

type Load = 'none' | 'running' | 'ended' | 'written_off';

/** A render outside its page, as the model sees it. */
interface Look {
	asked: boolean;
	settled: boolean;
	load: Load;
	/** its lookup settled while its load ran, before the upstream answered: it gave up on it */
	gave_up: boolean;
	/** its data request was aborted */
	aborted: boolean;
	/** it was answered by the upstream before it settled */
	upstream: boolean;
}

/** The upstream's answer for a page load, held until the model ends the load. */
class Upstream {
	readonly answer = Promise.withResolvers<Response>();
	answered = false;
}

/** One render outside its page: its request, its Kit fetch, and its page load's upstream. */
class Render {
	readonly event: RequestEvent;
	readonly path: string;
	upstream: Upstream | null = null;
	readonly #world: LookupWorld;
	readonly #i: number;

	constructor(world: LookupWorld, i: number, path: string) {
		this.#world = world;
		this.#i = i;
		this.path = path;
		const url = `https://a.test/__ogygia__?r=${path.slice(1)}`;
		this.event = {
			url: new URL(url),
			request: new Request(url, { headers: { referer: `https://a.test${path}` } }),
			params: {},
			route: { id: null },
			fetch: this.#fetch.bind(this),
			cookies: { get: Render.#no_cookie }
		} as unknown as RequestEvent;
	}

	ask(): void {
		void Promise.resolve(prepare_render_page(this.event, undefined, true)).then(
			this.#settled.bind(this)
		);
	}

	end(): void {
		end_request_scope(request_scope(this.event.request));
	}

	/** Kit's fetch of the page's data: ogygia's handle answers it with the upstream's answer. */
	#fetch(_: string, init?: RequestInit): Promise<Response> {
		const id = new Headers(init?.headers).get(PAGE_LOOKUP_ID_HEADER) ?? '';
		const upstream = (this.upstream = new Upstream());
		this.#world.load_started(this.#i, this);
		const answering = answering_lookup(id, upstream.answer.promise);
		const fetched = Promise.withResolvers<Response>();
		const signal = init?.signal;
		signal?.addEventListener('abort', this.#aborted.bind(this, fetched), { once: true });
		void answering.then(fetched.resolve);
		return fetched.promise;
	}

	#aborted(fetched: PromiseWithResolvers<Response>): void {
		this.#world.aborted(this.#i);
		fetched.reject(new DOMException('The operation was aborted.', 'AbortError'));
	}

	#settled(): void {
		this.#world.settled(this.#i);
	}

	static #no_cookie(this: void): undefined {
		return undefined;
	}
}

/** The real lookups of a process, the renders that ask, and the given-up loads past the model's
 *  places. */
class LookupWorld {
	readonly #renders: Render[];
	readonly #ballast: Render[];
	seen;

	constructor(lookups: number, places: number) {
		reset_page_lookups();
		configure_islands_endpoint(undefined);
		console.warn = this.#said.bind(this);
		this.seen = state({
			looks: Array.from({ length: lookups }, LookupWorld.#idle),
			/** the given-up loads past the model's places were asked */
			started: false,
			/** given-up loads past the model's places, not yet written off */
			ballast: 0,
			/** a load was written off twice, or one that was not running */
			wrong_write_off: false,
			/** In this step: the lookup that asked (-1: none). */
			asking: -1,
			/** In this step: the lookup whose request ended (-1: none). */
			ending: -1,
			/** In this step: a new lookup asked while every place held a given-up load. */
			asked_stuck: -1,
			/** In this step: a lookup that waited in line started its load. */
			handed_on: false,
			/** In this step: a lookup's deadline came while its load ran. */
			deadline_on_load: false,
			/** In this step: a given-up load was written off. */
			written_off: false
		});
		this.#renders = Array.from({ length: lookups }, this.#render.bind(this, 'p'));
		this.#ballast = Array.from(
			{ length: PAGE_LOOKUPS_AT_ONCE - places },
			this.#render.bind(this, 'ballast')
		);
	}

	/** The process starts with every place past the model's held by a load its lookup gave up on
	 *  (a step, not the setup: a lookup mints its id with `crypto.randomUUID`). */
	starts(): void {
		if (this.seen.started) return;
		this.seen.started = true;
		this.seen.ballast = this.#ballast.length;
		for (const r of this.#ballast) r.ask();
	}

	asks(): void {
		if (!this.seen.started) return;
		this.#new_step();
		// The lookups are alike but for their pages, so the next to ask is the first idle one.
		const i = this.seen.looks.findIndex(LookupWorld.#is_idle);
		if (i < 0) return;
		if (this.#given_up() >= PAGE_LOOKUPS_AT_ONCE) this.seen.asked_stuck = i;
		this.seen.asking = i;
		this.seen.looks[i]!.asked = true;
		this.#renders[i]!.ask();
	}

	request_ends(): void {
		if (!this.seen.started) return;
		this.#new_step();
		const out = this.#indexes(LookupWorld.#is_out);
		if (out.length === 0) return;
		const i = pick(...(out as [number, ...number[]]));
		this.seen.ending = i;
		this.#renders[i]!.end();
	}

	load_ends(): void {
		if (!this.seen.started) return;
		this.#new_step();
		const loading = this.#indexes(LookupWorld.#load_unanswered);
		if (loading.length === 0) return;
		const i = pick(...(loading as [number, ...number[]]));
		const ok = pick(true, false);
		const look = this.seen.looks[i]!;
		const upstream = this.#renders[i]!.upstream!;
		upstream.answered = true;
		if (!look.settled) look.upstream = true;
		if (look.load === 'running') look.load = 'ended';
		upstream.answer.resolve(
			ok
				? new Response(LookupWorld.#kit_data(i + 1))
				: new Response('upstream failed', { status: 503 })
		);
	}

	/** Render `i`'s page load started (`i` < 0: one past the model's places). */
	load_started(i: number, render: Render): void {
		if (i < 0) {
			queueMicrotask(render.end.bind(render));
			return;
		}
		const look = this.seen.looks[i]!;
		if (this.seen.asking !== i) this.seen.handed_on = true;
		look.load = 'running';
	}

	aborted(i: number): void {
		if (i >= 0) this.seen.looks[i]!.aborted = true;
	}

	settled(i: number): void {
		if (i < 0) return;
		const look = this.seen.looks[i]!;
		look.settled = true;
		if (look.load === 'running' && !look.upstream) {
			look.gave_up = true;
			if (this.seen.ending !== i) this.seen.deadline_on_load = true;
		}
	}

	at_most_max(): boolean {
		return this.#counted() <= PAGE_LOOKUPS_AT_ONCE;
	}

	waits_only_when_full(): boolean {
		return (
			!this.seen.looks.some(LookupWorld.#is_waiting) || this.#counted() === PAGE_LOOKUPS_AT_ONCE
		);
	}

	given_up_aborts(): boolean {
		return this.seen.looks.every(LookupWorld.#given_up_aborted);
	}

	only_given_up_aborts(): boolean {
		return this.seen.looks.every(LookupWorld.#aborted_only_given_up);
	}

	misses_at_once(): boolean {
		const i = this.seen.asked_stuck;
		if (i < 0) return true;
		const look = this.seen.looks[i]!;
		return look.settled && look.load === 'none';
	}

	written_off_once(): boolean {
		return !this.seen.wrong_write_off;
	}

	settles(): boolean {
		return this.seen.looks.every(LookupWorld.#settled_if_asked);
	}

	place_comes_back(): boolean {
		return this.#given_up() === 0;
	}

	handed_on(): boolean {
		return this.seen.handed_on;
	}

	deadline_on_load(): boolean {
		return this.seen.deadline_on_load;
	}

	missed_stuck(): boolean {
		return this.seen.asked_stuck >= 0 && this.misses_at_once();
	}

	written_off(): boolean {
		return this.seen.written_off;
	}

	/** The witnesses of `reaches` say what happened in this step only. */
	#new_step(): void {
		this.seen.asking = -1;
		this.seen.ending = -1;
		this.seen.asked_stuck = -1;
		this.seen.handed_on = false;
		this.seen.deadline_on_load = false;
		this.seen.written_off = false;
	}

	#render(kind: 'p' | 'ballast', _: unknown, i: number): Render {
		return new Render(this, kind === 'p' ? i : -1 - i, `/${kind}${i + 1}`);
	}

	#indexes(test: (look: Look) => boolean): number[] {
		const out: number[] = [];
		this.seen.looks.forEach(LookupWorld.#collect.bind(undefined, test, out));
		return out;
	}

	/** Loads that hold a place: running, or given up and not yet written off. */
	#counted(): number {
		return this.seen.looks.filter(LookupWorld.#holds).length + this.seen.ballast;
	}

	/** Places held by loads their lookups gave up on. */
	#given_up(): number {
		return this.seen.looks.filter(LookupWorld.#holds_given_up).length + this.seen.ballast;
	}

	#said(...args: unknown[]): void {
		const text = args.map(String).join(' ');
		if (!text.includes(WRITTEN_OFF)) return;
		this.seen.written_off = true;
		const ballast = /\/ballast\d+/.exec(text);
		if (ballast !== null) {
			if (this.seen.ballast === 0) this.seen.wrong_write_off = true;
			this.seen.ballast--;
			return;
		}
		const page = /\/p(\d+)/.exec(text);
		const look = page === null ? undefined : this.seen.looks[Number(page[1]) - 1];
		if (look?.load !== 'running') this.seen.wrong_write_off = true;
		else look.load = 'written_off';
	}

	static #idle(this: void): Look {
		return {
			asked: false,
			settled: false,
			load: 'none',
			gave_up: false,
			aborted: false,
			upstream: false
		};
	}

	static #collect(
		this: void,
		test: (look: Look) => boolean,
		out: number[],
		look: Look,
		i: number
	): void {
		if (test(look)) out.push(i);
	}

	static #is_idle(this: void, look: Look): boolean {
		return !look.asked;
	}

	static #is_out(this: void, look: Look): boolean {
		return look.asked && !look.settled;
	}

	static #is_waiting(this: void, look: Look): boolean {
		return look.asked && !look.settled && look.load === 'none';
	}

	static #load_unanswered(this: void, look: Look): boolean {
		return look.load === 'running' || look.load === 'written_off';
	}

	static #holds(this: void, look: Look): boolean {
		return look.load === 'running';
	}

	static #holds_given_up(this: void, look: Look): boolean {
		return look.load === 'running' && look.gave_up;
	}

	static #given_up_aborted(this: void, look: Look): boolean {
		return !look.gave_up || look.aborted;
	}

	static #aborted_only_given_up(this: void, look: Look): boolean {
		return !look.aborted || look.gave_up || (look.settled && !look.upstream);
	}

	static #settled_if_asked(this: void, look: Look): boolean {
		return !look.asked || look.settled;
	}

	static #kit_data(this: void, who: number): string {
		const nodes = [{ type: 'data', data: JSON.parse(devalue.stringify({ who })), uses: {} }];
		return `${JSON.stringify({ type: 'data', nodes })}\n`;
	}
}

function setup(): void {
	const sizes = setting('sizes', [
		{ lookups: 2, places: 1 },
		{ lookups: 2, places: 2 }
	]);
	random.uuid('l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'l10', 'l11', 'l12');
	const w = new LookupWorld(sizes.lookups, sizes.places);
	can('the process starts, its other places held by given-up loads', w.starts.bind(w));
	can('a render outside its page asks for its page', w.asks.bind(w));
	can('a render’s request ends', w.request_ends.bind(w));
	can('a page load ends, with Kit data or a 503', w.load_ends.bind(w));
	always('never more page loads hold places than there are places', w.at_most_max.bind(w));
	always(
		'a lookup waits in line only while every place holds a load that counts',
		w.waits_only_when_full.bind(w)
	);
	always('a lookup that gave up on its load aborted its data request', w.given_up_aborts.bind(w));
	always('only a lookup that gave up aborts its data request', w.only_given_up_aborts.bind(w));
	always(
		'with every place held by a load its lookup gave up on, a new lookup misses at once and starts no load',
		w.misses_at_once.bind(w)
	);
	always('only a running load is written off, and once', w.written_off_once.bind(w));
	eventually('every lookup settles', w.settles.bind(w));
	eventually('every place a given-up load holds comes back', w.place_comes_back.bind(w));
	reaches('a lookup that waited in line starts its load when a place frees', w.handed_on.bind(w));
	reaches('a lookup’s deadline comes while its load runs', w.deadline_on_load.bind(w));
	reaches('a new lookup misses at once: every place holds a given-up load', w.missed_stuck.bind(w));
	reaches('a given-up load is written off', w.written_off.bind(w));
	notChecked(
		'the lengths of the waits (test/render-page-bounded.test.ts holds them)',
		'a load whose data request ogygia’s handle never answers (its place goes back when Kit’s fetch settles)',
		'what an answered lookup reads: answered and failed loads differ only by what the render shows',
		'more than 2 lookups, or more than 2 places free at the start'
	);
}

model('page lookup', { steps: 8 }, setup);
