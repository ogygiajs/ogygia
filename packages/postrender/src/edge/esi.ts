/**
 * Edge holes (§8.1, §17.1): the exact markup the page store writes around a hole, and the
 * streaming parser the Cloudflare half stitches it with. The parser reads only this markup (a
 * string parser, not an HTML one), works on chunks, and runs each include when it reaches it, in
 * document order, one at a time: the first byte never waits for a hole.
 */
import { line } from '../messages.ts';

const REMOVE_OPEN = '<esi:remove>';
const REMOVE_CLOSE = '</esi:remove><esi:include src="';
const INCLUDE_CLOSE = '" onerror="continue"/>';

const escape_attr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const unescape_attr = (s: string): string => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** One hole as stored: its fallback region, then the include an ESI processor runs. Without ESI
 *  `<esi:remove>`'s children still render and the include is inert. */
export const esi_markup = (region: string, src: string): string =>
	`${REMOVE_OPEN}${region}${REMOVE_CLOSE}${escape_attr(src)}${INCLUDE_CLOSE}`;

/** What an include gives: a response whose body replaces the hole, or null to keep its fallback. */
export type Include = (src: string, n: number) => Promise<Response | null>;

/** The length of the longest suffix of `s` that is a prefix of `marker`. */
function partial_tail(s: string, marker: string): number {
	for (let n = Math.min(marker.length - 1, s.length); n > 0; n--)
		if (marker.startsWith(s.slice(s.length - n))) return n;
	return 0;
}

/** `res` with every hole stitched as the stream reaches it. Returns at once. */
export function esi(res: Response, include: Include): Response {
	if (res.body === null) return res;
	const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
	const enc = new TextEncoder();
	let buf = '';
	let done = false;
	let n = 0;
	const body = new ReadableStream<Uint8Array>({
		async pull(ctl) {
			for (;;) {
				const open = buf.indexOf(REMOVE_OPEN);
				if (open < 0) {
					// nothing to stitch in the buffer: send all but a tail that may start a marker
					const keep = done ? 0 : partial_tail(buf, REMOVE_OPEN);
					const out = buf.slice(0, buf.length - keep);
					buf = buf.slice(buf.length - keep);
					if (out) {
						ctl.enqueue(enc.encode(out));
						return;
					}
				} else {
					if (open > 0) {
						ctl.enqueue(enc.encode(buf.slice(0, open)));
						buf = buf.slice(open);
						return;
					}
					const close = buf.indexOf(REMOVE_CLOSE);
					const end = close < 0 ? -1 : buf.indexOf(INCLUDE_CLOSE, close + REMOVE_CLOSE.length);
					if (end >= 0) {
						const region = buf.slice(REMOVE_OPEN.length, close);
						const src = unescape_attr(buf.slice(close + REMOVE_CLOSE.length, end));
						buf = buf.slice(end + INCLUDE_CLOSE.length);
						// oxlint-disable-next-line ogygia/no-silent-failures -- an include that fails keeps the region's fallback
						const got = await include(src, n++).catch(() => null);
						if (got?.body) {
							const r = got.body.getReader();
							for (;;) {
								const c = await r.read();
								if (c.done) break;
								ctl.enqueue(c.value);
							}
						} else ctl.enqueue(enc.encode(region));
						return;
					}
					if (done) {
						// markup the store did not write whole: sent as it is
						ctl.enqueue(enc.encode(buf));
						buf = '';
						return;
					}
				}
				if (done) {
					ctl.close();
					return;
				}
				const c = await reader.read();
				if (c.done) done = true;
				else buf += c.value;
			}
		},
		cancel(reason) {
			return reader.cancel(reason);
		}
	});
	return new Response(body, {
		status: res.status,
		statusText: res.statusText,
		headers: res.headers
	});
}

/** Calls `at` exactly once, when `res`'s body ends ('end'), or is cancelled or fails ('left').
 *  What `at` throws is caught: nothing after the reads reaches the visitor as a throw. */
export function onEnd(res: Response, at: (how: 'end' | 'left') => void): Response {
	let called = false;
	const once = (how: 'end' | 'left'): void => {
		if (called) return;
		called = true;
		try {
			at(how);
		} catch (error) {
			console.error(line('postrender_edge_failed'), error);
		}
	};
	if (res.body === null) {
		once('end');
		return res;
	}
	const reader = res.body.getReader();
	const body = new ReadableStream<Uint8Array>({
		async pull(ctl) {
			try {
				const c = await reader.read();
				if (c.done) {
					ctl.close();
					once('end');
				} else ctl.enqueue(c.value);
			} catch (error) {
				once('left');
				ctl.error(error);
			}
		},
		cancel(reason) {
			once('left');
			return reader.cancel(reason);
		}
	});
	return new Response(body, {
		status: res.status,
		statusText: res.statusText,
		headers: res.headers
	});
}
