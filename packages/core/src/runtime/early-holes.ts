/**
 * The page's early hole requests, taken over at boot (the head started them: ../early-holes.ts).
 *
 * @packageDocumentation
 */
import { rootLife } from '@ogygia/machine';
import type { Life } from '@ogygia/machine';
import { EARLY_HOLES_KEY, type EarlyHole } from '../early-holes.ts';
import { frameAddress } from '../frame.ts';
import { renew, start } from './frame-store.ts';
import { streamFrames } from './frame-nav.ts';
import { read_hole } from './hole-fetch.ts';

const PARKED = Symbol.for(EARLY_HOLES_KEY);
type Host = { [PARKED]?: readonly EarlyHole[] };

/**
 * Take the parked requests over, once (the global is emptied). A batch is read as the batch it is
 * (./frame-nav.ts `streamFrames`): its holes' addresses are reserved, each hole's wake joins its
 * part, and a hole it does not carry asks on its own. A hole's own request becomes the flight at
 * its frame-store address, its response read the way every hole answer is (./hole-fetch.ts
 * `read_hole`): the hole's own wake joins it, a batch leaves the address out, and the response is
 * read once. A request nobody joined is cancelled with the visit; a refused answer no hole heard
 * waits at its address for the hole that asks.
 */
export function adopt_early_holes(visit: Life): void {
	const host = globalThis as Host;
	const parked = host[PARKED];
	if (!parked) return;
	delete host[PARKED];
	for (const hole of parked) {
		const { response, controller } = hole;
		if ('batch' in hole) {
			// oxlint-disable-next-line ogygia/no-silent-failures -- a batch settles on every end, and the holes it did not carry ask on their own
			void streamFrames(hole.batch, 'page', visit, undefined, {
				response,
				controller,
				at: hole.at
			});
			continue;
		}
		const { url } = hole;
		const address = frameAddress(url);
		start(
			address,
			async (signal) => {
				// @why its last caller leaving cancels the request in the network (test: test/browser/early-holes.test.ts › that nobody joins, left before its answer lands: cancelled in the network, nothing written, nothing unhandled)
				const tie = rootLife();
				tie.listen(signal, 'abort', () => controller.abort(signal.reason));
				try {
					return await read_hole(url, response, {
						signal,
						renewed: (fresh) => renew(address, fresh)
					});
				} finally {
					tie.close();
				}
			},
			visit.signal
		);
	}
}
