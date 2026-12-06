/**
 * Which of the visitor's cookies a server's answer was made from. The app's first handle hands its
 * event to {@link WATCH_KEY} on `globalThis` (palaestra's and the generated app's hooks do); the
 * watch notes every cookie the render reads by name, and a read of them all (`getAll`, or the
 * `cookie` header itself) as all. A render's own same-origin fetches run inside it, so their reads
 * are the render's too. An answer whose app never handed its event over read what nobody knows.
 *
 * The CDN keeps each stored answer's reads beside it: a copy served to another visitor is that
 * visitor's own answer when every cookie it was made from is the same for both (test/cdn-cross.node.test.ts).
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** The global an app's first handle calls with its event. */
export const WATCH_KEY = '__ogygia_sim_watch';

/** The cookies one answer was made from. */
export class CookieReads {
	/** Whether the app handed its event over: if not, nobody knows what it read. */
	watched = false;
	/** Whether it read every cookie at once. */
	all = false;
	readonly names = new Set<string>();

	/** Whether an answer made from these reads for `made_for`'s cookies is not `served_to`'s own. */
	personal(made_for: string, served_to: string): boolean {
		if (made_for === served_to) return false;
		if (!this.watched) return true;
		if (this.all) return true;
		const a = jar(made_for);
		const b = jar(served_to);
		for (const name of this.names) if (a.get(name) !== b.get(name)) return true;
		return false;
	}
}

/** A `cookie` header's values by name (the first of a name wins, as Kit reads it). */
function jar(header: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const part of header.split(';')) {
		const eq = part.indexOf('=');
		if (eq === -1) continue;
		const name = part.slice(0, eq).trim();
		if (!out.has(name)) out.set(name, part.slice(eq + 1).trim());
	}
	return out;
}

const reading = new AsyncLocalStorage<CookieReads>();
const reads_of = new WeakMap<Request, CookieReads>();

/** Runs `answer` for `request`, noting the cookies it reads. */
export function noting_reads<T>(request: Request, answer: () => Promise<T>): Promise<T> {
	const reads = new CookieReads();
	reads_of.set(request, reads);
	(globalThis as Record<string, unknown>)[WATCH_KEY] ??= watch;
	return reading.run(reads, answer);
}

/** Notes that the answer being made read no cookie: a file the server sends as it is. */
export function read_nothing(): void {
	const reads = reading.getStore();
	if (reads !== undefined) reads.watched = true;
}

/** The cookies `request`'s answer read, or null when no server noted them. */
export function reads_of_request(request: Request): CookieReads | null {
	return reads_of.get(request) ?? null;
}

type Event = {
	cookies: { get(name: string, opts?: unknown): unknown; getAll(opts?: unknown): unknown[] };
	request: Request;
};

const HEADER_READS: readonly string[] = [
	'entries',
	'forEach',
	'keys',
	'values',
	Symbol.iterator
] as never;

/** Notes `event`'s cookie reads from now on, on the answer being made. */
function watch(event: Event): void {
	const reads = reading.getStore();
	if (reads === undefined) return;
	reads.watched = true;
	const { cookies } = event;
	const get = cookies.get.bind(cookies);
	const get_all = cookies.getAll.bind(cookies);
	cookies.get = (name, opts) => {
		reads.names.add(name);
		return get(name, opts);
	};
	cookies.getAll = (opts) => {
		reads.all = true;
		return get_all(opts);
	};
	const headers = event.request.headers as unknown as Record<string | symbol, unknown>;
	const sent = event.request.headers.has('cookie');
	for (const key of ['get', 'has'] as const) {
		const own = event.request.headers[key].bind(event.request.headers);
		headers[key] = (name: string) => {
			if (name.toLowerCase() === 'cookie') reads.all = true;
			return own(name);
		};
	}
	for (const key of HEADER_READS as unknown as Array<string | symbol>) {
		const own = (headers[key] as (...a: unknown[]) => unknown).bind(event.request.headers);
		headers[key] = (...a: unknown[]) => {
			if (sent) reads.all = true;
			return own(...a);
		};
	}
}

/** The cookies each page store's kept copy was made from, by its etag (the render's identity): a
 *  copy the store answers with was made from what the render it kept read. */
export class KeptReads {
	readonly #by_etag = new Map<string, CookieReads | null>();

	/** The cookies `response` was made from, given `reads`, the ones its request's answer read: a
	 *  kept copy's are its render's, unknown when that render was not seen. */
	of(response: Response, reads: CookieReads | null): CookieReads | null {
		const via = response.headers.get('x-ogygia-postrender');
		const etag = response.headers.get('etag');
		if (via === 'stored' && etag !== null) this.#by_etag.set(etag, reads);
		if (via !== 'hit' && via !== 'join') return reads;
		return etag === null ? null : (this.#by_etag.get(etag) ?? null);
	}
}
