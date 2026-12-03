import { net, timers } from '@ogygia/machine';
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

/**
 * The one way a request leaves for a peer's fragment, widget or thaw handle: signed when there is a
 * key, and never past a redirect. A peer's document carries its page's redirect (`location`), so a
 * 3xx on the wire is no answer of the peer's: it comes back as it is, an error status its caller
 * fails the hop on, and its target is never asked, so the signature and the visitor's claims go
 * nowhere but the peer. Test: test/peer-redirect.test.ts (#2367).
 */
export function peer_fetch(u: URL, hop: Hop): Promise<Response> {
	const method = hop.method ?? 'GET';
	const signed = hop.key
		? sign_headers(hop.key, method, u, hop.body, hop.claims, hop.audience)
		: {};
	return net.fetch(u, {
		method,
		body: hop.body,
		redirect: 'manual',
		signal: timers.timeout(hop.timeout, hop.signal),
		headers: {
			...hop.headers,
			...signed,
			...(hop.traceparent ? { traceparent: hop.traceparent } : {})
		}
	});
}
