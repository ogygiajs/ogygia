/**
 * WHICH HOLES SHARE A BATCH, AND HOW THEY GROUP: one rule for the server, which writes the page's
 * early holes already grouped into its head (./early-holes-head.ts), and the runtime, which sends
 * its holes' batches (./runtime/frame-nav.ts `send_batches`). Universal and free of browser globals.
 *
 * @packageDocumentation
 */
import { frameAddress } from './frame.ts';

const MAX_BATCH = 32;

/**
 * How far off a browser's clock may be, in seconds, when it reads a capability's signed `exp`: the
 * one value the head's early start (./early-holes.ts, passed in: it cannot import) and the runtime
 * (./runtime/region-endpoint-url.ts) both read.
 */
export const CLOCK_SKEW_SEC = 300;

const REGION_CALL_RE = /[?&]id=/;
const PUBLIC_HOLE_RE = /&smax=[1-9]/;

/** A set of holes as requests: the batches, each a list of endpoints that share one path (it is
 *  POSTed there), and the holes that go alone. */
export type BatchGroups = { batches: string[][]; alone: string[] };

/**
 * Can this hole ride a batch, whatever the clock says? Not one a cache may keep: a `ttl` hole's GET
 * is cacheable by the browser and a public (`smax`) one by a CDN, a batch POST never is. (Whether its capability expired is the browser clock's
 * to say: ./runtime/region-endpoint-url.ts `joins_batch`.)
 */
export function batchable(endpoint: string): boolean {
	// (`smax=0` is a hole inside a public one: its answer is its visitor's, and batches)
	return !endpoint.includes('&ttl=') && !PUBLIC_HOLE_RE.test(endpoint);
}

/**
 * Group `list` into batches. Each call is asked for once: a hole whose call (its frame address, the
 * capability left out) came before is dropped, whatever its `exp` and `sig`, so a call signed twice
 * is rendered once. A hole that is no region call (a plugin's endpoint, a peer widget), a hole
 * `rides` turns down, and a path's lone hole go alone; the rest go in batches of at most
 * {@link MAX_BATCH}, one endpoint path per batch (#917, #987).
 */
export function group_batches(
	list: readonly string[],
	rides: (endpoint: string, address: string) => boolean = batchable
): BatchGroups {
	const by_path = new Map<string, string[]>();
	const seen = new Set<string>();
	const alone: string[] = [];
	for (const e of list) {
		const a = frameAddress(e);
		if (seen.has(a)) continue;
		seen.add(a);
		if (!REGION_CALL_RE.test(e) || !rides(e, a)) {
			alone.push(e);
			continue;
		}
		const path = e.slice(0, e.indexOf('?'));
		const same = by_path.get(path);
		if (same) same.push(e);
		else by_path.set(path, [e]);
	}
	const batches: string[][] = [];
	for (const same of by_path.values())
		if (same.length < 2) alone.push(...same);
		else
			for (let i = 0; i < same.length; i += MAX_BATCH) batches.push(same.slice(i, i + MAX_BATCH));
	return { batches, alone };
}
