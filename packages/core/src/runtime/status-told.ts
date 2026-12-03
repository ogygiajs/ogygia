/**
 * @packageDocumentation
 * The status of a retry whose timing told none (WebKit's), asked of the server once: loaded on use
 * by ./import-again.ts, only after a retry failed, so the boot carries none of it.
 */
import { net } from '@ogygia/machine';
import * as life from '@ogygia/machine';

const STATUS_WAIT_MS = 5000;

// @why WebKit's resource timing has no responseStatus, and a 404 has a response start, so the timing alone cannot tell a 404 from a file that came (test: test/import-again.test.ts › a retry the server answered with a 404, timed as WebKit does (a response start, no status), is no stuck loader: no reload is asked for, and the next call asks again (#2325))
/** The status the server answers `url` with, asked once with a `HEAD` (at most 5 s); `null` when
 *  the ask gets no response (a dropped request, a code origin that answers without CORS). */
export function status_told(url: string): Promise<number | null> {
	const wait = life.rootLife();
	const ask = new AbortController();
	wait.later(() => ask.abort(), STATUS_WAIT_MS);
	// oxlint-disable-next-line ogygia/no-silent-failures -- a read that got no response tells nothing: the retry reads as one whose file did not come, so it is asked for again
	return net
		.fetch(url, { method: 'HEAD', cache: 'no-store', signal: ask.signal })
		.then(
			(response) => response.status,
			() => null
		)
		.finally(() => wait.close());
}
