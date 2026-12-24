/**
 * CookieCarry (was internal/formal/designs/CookieCarry.tla) on the real `CookieCarry`
 * (src/server/cookie-carry.ts) and Kit's own cookies, as `ogygia.handle()` and a route table served
 * from the hook drive them: the carry starts as the request to `/p.html` comes in, the app writes
 * cookies, and the table's answer leaves through `CookieCarry.send`, in every order.
 *
 * "The handle records every cookie set from the start of the request, with `cookies.set` or copied
 * by Kit's fetch from a sub-request the app answered (`served`): each once, keyed as Kit keys it
 * (domain, resolved path, encoded name), its last write winning, and a path ending in `.html` sent
 * for its data file too. Only the first answer carries them. A write of the request's own after
 * that answer is refused with `cookie_after_answer`."
 */
import { defineModel, defineSpec, need } from 'anumana';
import type { RequestEvent } from '@sveltejs/kit';
import { CookieCarry } from '../../src/server/cookie-carry.ts';
import { get_cookies } from './kit-cookies.js';

/** A cookie's name. */
type Name = 'a' | 'b';
/** How a write gives its path: `/`, `/p.html`, or left to resolve (`''`, or no Path at /p.html/sub). */
type Form = 'root' | 'page' | 'here';
/** The domain a write names: none, or (at `/` only) `example.com`. */
type Domain = 'host' | 'example.com';
/** A `cookies.set`; a sub-request the app answered (`served`); one anyone else answered. */
type Source = 'set' | 'served' | 'foreign';
/** What became of a write. */
type Took = 'taken' | 'refused';

/** One `set-cookie` line an answer carries: name, domain, path, and the place of its write. */
interface Line {
	readonly n: string;
	readonly d: string;
	readonly p: string;
	readonly v: number;
}

const ORIGIN = 'http://example.com';
const PAGE = `${ORIGIN}/p.html`;
const HTML = '/p.html';
const DATA_FILE = '/p.html__data.json';
const PATH_OF: Record<Form, string> = { root: '/', page: HTML, here: HTML };
const SET_PATH: Record<Form, string> = { root: '/', page: HTML, here: '' };

/** One request with Kit's cookies on it, the carry started as it came in. */
class CookieRequest {
	readonly #event: RequestEvent;
	#writes = 0;
	#sub: Response | null = null;

	constructor() {
		const url = new URL(PAGE);
		const request = new Request(url);
		const kit = get_cookies(request, url);
		kit.set_trailing_slash('never');
		this.#event = {
			request,
			url,
			cookies: kit.cookies,
			isSubRequest: false,
			fetch: this.#fetch.bind(this)
		} as unknown as RequestEvent;
		CookieCarry.start(this.#event);
	}

	/** The app writes cookie `n`, its value its place among the writes (`v1`, `v2`, …). */
	async write(n: Name, f: Form, d: Domain, src: Source): Promise<Took> {
		const value = `v${++this.#writes}`;
		const domain = d === 'host' ? undefined : d;
		if (src === 'set') return this.#set(n, value, SET_PATH[f], domain);
		const at = f === 'here' ? `${PAGE}/sub` : `${ORIGIN}/sub`;
		const line =
			(f === 'here' ? `${n}=${value}` : `${n}=${value}; Path=${PATH_OF[f]}`) +
			(domain === undefined ? '' : `; Domain=${domain}`);
		this.#sub = new Response('sub', { headers: { 'set-cookie': line } });
		if (src === 'served')
			CookieCarry.served({ isSubRequest: true, request: new Request(at) } as RequestEvent, this.#sub);
		try {
			await this.#event.fetch(at);
			return 'taken';
		} catch (error) {
			return CookieRequest.#refusal(error);
		}
	}

	/** An answer leaves through the carry: the `set-cookie` lines it carries, sorted. */
	send(): Line[] {
		const res = CookieCarry.send(this.#event, new Response('page'));
		return res.headers.getSetCookie().map(CookieRequest.#line).sort(CookieRequest.#order);
	}

	#set(n: Name, value: string, path: string, domain: string | undefined): Took {
		try {
			this.#event.cookies.set(n, value, { path, domain });
			return 'taken';
		} catch (error) {
			return CookieRequest.#refusal(error);
		}
	}

	/** Kit's fetch, serving the sub-request in process. */
	#fetch(): Promise<Response> {
		return Promise.resolve(this.#sub!);
	}

	static #refusal(this: void, error: unknown): Took {
		if ((error as { code?: unknown }).code === 'cookie_after_answer') return 'refused';
		throw error;
	}

	static #line(this: void, header: string): Line {
		const [pair, ...attrs] = header.split(';');
		const [n, value] = pair!.split('=') as [string, string];
		let p = '?';
		let d = 'host';
		for (const attr of attrs) {
			const [key, v] = attr.trim().split('=') as [string, string | undefined];
			if (key.toLowerCase() === 'path') p = v ?? '';
			if (key.toLowerCase() === 'domain') d = v ?? '';
		}
		return { n, d, p, v: Number(value.slice(1)) };
	}

	static #order(this: void, a: Line, b: Line): number {
		return a.v - b.v || a.p.localeCompare(b.p);
	}
}

interface S {
	/** Writes made so far, any source: the next one's value is `writes + 1`. */
	writes: number;
	/** The request's own writes before the first answer, in order. */
	own: Line[];
	answers: number;
}

/** The first answer's lines: each key's last own write, and a twin for its data file at `.html`. */
const carried = (s: S): Line[] => {
	const last = new Map<string, Line>();
	for (const w of s.own) last.set(`${w.d}|${w.p}|${w.n}`, w);
	return [...last.values()]
		.flatMap((l) => (l.p === HTML ? [l, { ...l, p: DATA_FILE }] : [l]))
		.sort((a, b) => a.v - b.v || a.p.localeCompare(b.p));
};

const spec = defineSpec({
	of: CookieRequest,
	state: { writes: 0, own: [], answers: 0 } as S,
	actions: {
		write(s, n: Name, f: Form, d: Domain, src: Source) {
			need(f === 'root' || d === 'host');
			const v = ++s.writes;
			if (src === 'foreign') return 'taken';
			if (s.answers > 0) return 'refused';
			s.own.push({ n, d, p: PATH_OF[f], v });
			return 'taken';
		},
		send(s) {
			return s.answers++ === 0 ? carried(s) : [];
		}
	},
	reaches: {
		'a write of the request’s own after the answer is refused': (_s, _was, step) =>
			step.name === 'write' && step.result === 'refused',
		'an answer sends a cookie for its data file': (_s, _was, step) =>
			step.name === 'send' && (step.result as Line[]).some((l) => l.p === DATA_FILE)
	}
});

export default defineModel({
	spec,
	create: () => new CookieRequest(),
	limits: { steps: 4, each: { write: 2, send: 2 } }
});
