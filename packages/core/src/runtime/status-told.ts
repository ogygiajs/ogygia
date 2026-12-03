/**
 * @packageDocumentation
 * The status of a retry whose timing told none (WebKit's), asked of the server once: loaded on use
 * by ./import-again.ts, only after a retry failed, so the boot carries none of it. It imports
 * nothing: its caller hands it the network port's `fetch` (one function, never the port's whole
 * namespace, which the bundler would build into the boot) and the wait's owner.
 */
import type { Life, net as Net } from '@ogygia/machine';

const STATUS_WAIT_MS = 5000;
/** The answers of a server that does not take `HEAD`: they say nothing of the file. */
const NO_HEAD: ReadonlySet<number> = new Set([405, 501]);

// @why WebKit's resource timing has no responseStatus, and a 404 has a response start, so the timing alone cannot tell a 404 from a file that came (test: test/import-again.test.ts › a retry the server answered with a 404, timed as WebKit does (a response start, no status), is no stuck loader: no reload is asked for, and the next call asks again (#2325))
/** The status the server answers `url` with, asked once with a `HEAD` through `send` (the network
 *  port's `fetch`; at most 5 s, `wait` its owner, closed once it settles); `null` when the ask gets
 *  no response (a dropped request, a code origin that answers without CORS, a CSP that blocks it) or
 *  the server does not take `HEAD` (405, 501). */
export function status_told(
	url: string,
	send: typeof Net.fetch,
	wait: Life
): Promise<number | null> {
	const ask = new AbortController();
	wait.later(() => ask.abort(), STATUS_WAIT_MS);
	// oxlint-disable-next-line ogygia/no-silent-failures -- a read that got no response tells nothing: the retry reads as one whose file did not come, so it is asked for again
	return send(url, { method: 'HEAD', cache: 'no-store', signal: ask.signal })
		.then(
			(response) => (NO_HEAD.has(response.status) ? null : response.status),
			() => null
		)
		.finally(() => wait.close());
}
