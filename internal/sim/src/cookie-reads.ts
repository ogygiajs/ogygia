/**
 * Which of the visitor's cookies a server's answer was made from, and for whom. The app's handle
 * hands its event to {@link WATCH_KEY} on `globalThis` (palaestra's and the generated apps' hooks
 * do); the watch notes every cookie the render reads by name, a read of them all (`getAll`, or the
 * `cookie` header itself, or every header, while one was sent) as all, and a read that only learns
 * whether there was a cookie as presence. The request's clones are watched too. A render's own
 * same-origin fetches run inside it, and a request it sends another server with cookies on it is
 * answered inside it: what those read is the render's too. An answer whose app never handed its
 * event over read what nobody knows.
 *
 * {@link Provenance} records each answer once, by its bytes: an answer with the bytes of an earlier
 * one, made from less than that one read, is a replay of it (a page store, a memo, any server-side
 * cache), so it was made for that one's visitor from that one's reads (test/cdn-cross.node.test.ts).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

/** The global an app's handle calls with its event. */
export const WATCH_KEY = '__ogygia_sim_watch';

/** The cookies one answer was made from. */
export class CookieReads {
	readonly #parent: CookieReads | null;
	/** Whether the app handed its event over: if not, nobody knows what it read. */
	watched = false;
	/** Whether a request it sent another server with cookies on it read what nobody knows. */
	unseen = false;
	/** Whether it read every cookie at once. */
	all = false;
	/** Whether it learned whether a cookie was sent. */
	presence = false;
	readonly names = new Set<string>();

	/** A new read set whose reads are also `parent`'s. */
	constructor(parent: CookieReads | null = null) {
		this.#parent = parent;
	}

	/** Notes a read of the cookie `name`. */
	name(name: string): void {
		this.names.add(name);
		this.#parent?.name(name);
	}

	/** Notes a read of every cookie. */
	every(): void {
		this.all = true;
		this.#parent?.every();
	}

	/** Notes a read of whether a cookie was sent. */
	sent(): void {
		this.presence = true;
		this.#parent?.sent();
	}

	/** Notes a read nobody saw. */
	lost(): void {
		this.unseen = true;
		this.#parent?.lost();
	}

	/** Whether an answer made from these reads for `made_for`'s cookies is not `served_to`'s own. */
	personal(made_for: string, served_to: string): boolean {
		if (made_for === served_to) return false;
		if (!this.watched || this.unseen || this.all) return true;
		if (this.presence && (made_for === '') !== (served_to === '')) return true;
		const a = jar(made_for);
		const b = jar(served_to);
		for (const name of this.names) if (a.get(name) !== b.get(name)) return true;
		return false;
	}

	/** Whether these reads, a render's, take in all of `earlier`'s: a render that read less than
	 *  an earlier one with the same bytes did not make them. */
	covers(earlier: CookieReads | null): boolean {
		if (!this.watched || this.unseen) return false;
		if (earlier === null || !earlier.watched || this.all) return true;
		if (earlier.all || earlier.unseen || (earlier.presence && !this.presence)) return false;
		for (const name of earlier.names) if (!this.names.has(name)) return false;
		return true;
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

/** Runs `answer` for `request`, noting the cookies it reads; inside another answer that sent it
 *  with cookies on, they are that answer's reads too. */
export async function noting_reads<T>(request: Request, answer: () => Promise<T>): Promise<T> {
	const outer = reading.getStore();
	const carried = outer !== undefined && request.headers.has('cookie');
	const reads = new CookieReads(carried ? outer : null);
	reads_of.set(request, reads);
	(globalThis as Record<string, unknown>)[WATCH_KEY] ??= watch;
	try {
		return await reading.run(reads, answer);
	} finally {
		if (carried && !reads.watched) reads.lost();
	}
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

const WHOLE: readonly (string | symbol)[] = [
	'entries',
	'forEach',
	'keys',
	'values',
	Symbol.iterator
];

/** Notes `event`'s cookie reads from now on, on the answer being made. */
function watch(event: Event): void {
	const reads = reading.getStore();
	if (reads === undefined) return;
	reads.watched = true;
	const { cookies } = event;
	const get = cookies.get.bind(cookies);
	const get_all = cookies.getAll.bind(cookies);
	cookies.get = (name, opts) => {
		reads.name(name);
		return get(name, opts);
	};
	cookies.getAll = (opts) => {
		reads.every();
		return get_all(opts);
	};
	watch_request(event.request, reads);
}

/** Notes reads of `request`'s cookie header, and of its clones', on `reads`. */
function watch_request(request: Request, reads: CookieReads): void {
	const headers = request.headers;
	const patched = headers as unknown as Record<string | symbol, unknown>;
	const whole = (): void => {
		if (Headers.prototype.has.call(headers, 'cookie')) reads.every();
		else reads.sent();
	};
	const get = headers.get.bind(headers);
	const has = headers.has.bind(headers);
	patched.get = (name: string) => {
		if (name.toLowerCase() === 'cookie') whole();
		return get(name);
	};
	patched.has = (name: string) => {
		if (name.toLowerCase() === 'cookie') reads.sent();
		return has(name);
	};
	for (const key of WHOLE) {
		const own = (patched[key] as (...a: unknown[]) => unknown).bind(headers);
		patched[key] = (...a: unknown[]) => {
			whole();
			return own(...a);
		};
	}
	const clone = request.clone.bind(request);
	request.clone = () => {
		const copy = clone();
		watch_request(copy, reads);
		return copy;
	};
}

/** Who an answer was made for, and from which of their cookies. */
export interface Made {
	readonly made_for: string;
	readonly reads: CookieReads | null;
}

/**
 * Each answer the servers gave, by its bytes: a replay of an earlier answer (the same bytes, from
 * a render that read less) was made for that answer's visitor from its reads. Every ogygia page
 * carries a mark of its own, so two renders of one page never share bytes by chance.
 */
export class Provenance {
	readonly #by_bytes = new Map<string, Made>();
	readonly #noted = new WeakMap<Request, Promise<Made>>();

	/** Notes `response`, the servers' answer to `request`, before anything reads its body: who it
	 *  was made for, once its body is all there. */
	note(request: Request, response: Response): Promise<Made> {
		const known = this.#noted.get(request);
		if (known !== undefined) return known;
		const own = (): Made => ({
			made_for: Headers.prototype.get.call(request.headers, 'cookie') ?? '',
			reads: reads_of_request(request)
		});
		const made = response
			.clone()
			.arrayBuffer()
			.then(
				(body) => this.#place(createHash('sha1').update(new Uint8Array(body)).digest('hex'), own()),
				// oxlint-disable-next-line ogygia/no-silent-failures -- a body that broke is no replay of anything: the answer is its own render's
				() => own()
			);
		this.#noted.set(request, made);
		return made;
	}

	/** Who `request`'s answer was made for, once noted; null when it never was. */
	made(request: Request): Promise<Made> | null {
		return this.#noted.get(request) ?? null;
	}

	#place(bytes: string, now: Made): Made {
		const first = this.#by_bytes.get(bytes);
		if (first === undefined) {
			this.#by_bytes.set(bytes, now);
			return now;
		}
		return now.reads?.covers(first.reads) ? now : first;
	}
}
