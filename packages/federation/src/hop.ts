import { bug } from 'anumana/code';
import { net, noop, timers } from '@ogygia/machine';
import { sign_headers, type Claims } from './wire.ts';

/** One request to a peer, as {@link peer_fetch} sends it. */
export interface Hop {
	/** This app's private key: the request is signed with it (none: sent unsigned). */
	key: string | undefined;
	/** The audience the signature binds (default: the URL's host). */
	audience?: string;
	method?: 'GET' | 'POST';
	headers?: Record<string, string>;
	body?: ArrayBuffer;
	claims?: Claims;
	traceparent?: string;
	/** How long the peer has to answer. */
	timeout: number;
	/** The asking request's end: it aborts the fetch. */
	signal?: AbortSignal;
}

/** A peer's answer that was a redirect, or came from somewhere a redirect led: never the peer's
 *  own answer. `asked`: the URL the request was sent to. */
export class Redirected extends Error {
	override name = 'Redirected';
	readonly asked: string;
	/** What the peer answered, as its warning says it. */
	readonly what: string;
	constructor(asked: string, status: number) {
		const what = `${status >= 300 && status < 400 ? `a ${status} redirect` : 'a redirect'}, which is never followed`;
		super(`answered ${what}`);
		this.asked = asked;
		this.what = what;
	}
}

/** Whether `res`, the answer to a request sent to `u` with `redirect: 'manual'`, is no answer of
 *  `u`'s origin: a redirect (a 3xx, or an opaque one), or an answer a `fetch` the app replaced
 *  brought back from elsewhere anyway (marked `redirected`, or on another origin). Every request
 *  to a peer reads an answer only when this is false. */
export function moved(res: Response, u: URL): boolean {
	if (res.type === 'opaqueredirect' || res.redirected) return true;
	if (res.status >= 300 && res.status < 400) return true;
	if (!res.url) return false;
	return !URL.canParse(res.url) || new URL(res.url).origin !== u.origin;
}

/** Lets a peer's answer go without reading it: its body is cancelled, so its connection is
 *  freed now, not when it is collected. Every answer a request to a peer does not read goes here.
 *  Test: test/peer-failover.test.ts (#2873). */
export function drop_answer(res: Response | Redirected | null | undefined): undefined {
	// oxlint-disable-next-line ogygia/no-silent-failures -- the answer is not read, only let go
	if (res instanceof Response) res.body?.cancel().then(undefined, noop);
	return undefined;
}

/**
 * The one way a request leaves for a peer's fragment, widget or thaw handle: signed when there is a
 * key, and never past a redirect. A peer's document carries its page's redirect (`location`), so a
 * 3xx on the wire is no answer of the peer's: it is sent with `redirect: 'manual'`, so its target is
 * never asked and the signature and the visitor's claims go nowhere but the peer. A redirect, or an
 * answer a replaced `fetch` brought back from elsewhere anyway, is thrown as {@link Redirected},
 * its body let go. Test: test/peer-redirect.test.ts (#2367).
 */
export async function peer_fetch(u: URL, hop: Hop): Promise<Response> {
	const method = hop.method ?? 'GET';
	const signed = hop.key
		? sign_headers(hop.key, method, u, hop.body, hop.claims, hop.audience)
		: {};
	const res = await net.fetch(u, {
		method,
		body: hop.body,
		redirect: bug('follows') ? 'follow' : 'manual',
		signal: timers.timeout(hop.timeout, hop.signal),
		headers: {
			...hop.headers,
			...signed,
			...(hop.traceparent ? { traceparent: hop.traceparent } : {})
		}
	});
	if (!bug('reads_redirect') && moved(res, u)) {
		drop_answer(res);
		throw new Redirected(u.href, res.status);
	}
	return res;
}
