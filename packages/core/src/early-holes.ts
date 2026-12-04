/**
 * THE EARLY START OF A HOLE THAT LOADS AT ONCE. A `defer: 'load'` hole's request starts during the
 * HTML parse, before the runtime is in, so its answer is on its way when the hole wakes. The page's
 * head carries one data block (the requests, JSON: no CSP allowance needed) and one inline script
 * that is the same bytes on every page ({@link start_early_holes}): it sends them and parks them on
 * one global. The server writes the holes already grouped by the one batch rule (./batches.ts
 * `group_batches`, the rule the runtime's batches follow): one batch is one pass through the app's
 * handle chain and one page-facts lookup for all of its holes. The runtime takes the requests over
 * in the frame store (./runtime/early-holes.ts), so each hole is asked for once. (A
 * `<link rel="preload" as="fetch">` did the early start before: WebKit never hands one to a later
 * `fetch()`, and every hole was asked for, and rendered, twice there: #404.)
 *
 * The script never changes, so its hash is a constant: a policy that would block it gets that hash
 * (./server/early-holes-csp.ts, computed from the text ./early-holes-head.ts writes). Universal and
 * import-free: the runtime reads the global through it.
 */

/** The id of the head's data block: the `load` holes' requests, as the server grouped them. */
export const EARLY_HOLES_ID = 'ogygia-early-holes';

/** The `Symbol.for` name of the global the script parks its requests on (a list of
 *  {@link EarlyHole}), until the runtime takes them over. */
export const EARLY_HOLES_KEY = 'ogygia.early-holes';

/** One request the head started: the `fetch` and the controller that cancels it (what takes it over
 *  owns it). A hole's own GET carries its endpoint, resolved (`url`); a batch POST carries the
 *  endpoints it asks for, as rendered (`batch`), and when it left (`at`, `performance.now()`). The
 *  runtime reads `at` on `clock.mono()`'s clock, which is `performance.now()` only while the clock
 *  port is the real one: under a stepped clock (a sim, a test that spies on `clock.mono`) a head
 *  batch's timing is wrong. */
export type EarlyHole = { response: Promise<Response>; controller: AbortController } & (
	| { url: string }
	| { batch: string[]; at: number }
);

/**
 * The early start, run inline in the head (`script()` writes its source: self-contained, browser
 * globals only). The data block lists the requests as the server grouped them: a list is one batch
 * POST, a string one hole's own GET, resolved against the document's base as the runtime resolves
 * it. The one thing the server cannot know is the browser's clock: a batch holding a hole whose
 * capability expired (a cached document) sends every hole of that batch alone, each as its own GET,
 * so the expired one renews on its own (the runtime would send only that one alone and batch the
 * rest: ./runtime/region-endpoint-url.ts `joins_batch`). A hole whose capability expired by more than
 * `skew` is not asked for at all: the server could only refuse it, and the runtime asks for its
 * renewal at once (./runtime/hole-fetch.ts `fetch_hole`). `skew` is the one clock slack the runtime
 * reads too (./batches.ts `CLOCK_SKEW_SEC`), passed in since this script cannot import. A request
 * that fails is the runtime's to say when it takes it over: the park only keeps its rejection from
 * reading as unhandled.
 */
export function start_early_holes(id: string, key: string, skew: number): void {
	const data = document.getElementById(id);
	if (!data) return;
	const parked: EarlyHole[] = [];
	// oxlint-disable-next-line ogygia/ports -- this function's source is an inline head script (no imports, a fixed CSP hash)
	const now = Date.now() / 1000;
	const exp_of = (endpoint: string) =>
		Number(new URL(endpoint, document.baseURI).searchParams.get('exp'));
	const expired = (endpoint: string) => {
		const exp = exp_of(endpoint);
		return exp > 0 && exp <= now + skew;
	};
	const send = (url: string, init: RequestInit) => {
		const controller = new AbortController();
		// oxlint-disable-next-line ogygia/ports -- this function's source is an inline head script (no imports, a fixed CSP hash)
		const response = fetch(url, { ...init, credentials: 'same-origin', signal: controller.signal });
		// oxlint-disable-next-line ogygia/no-silent-failures -- the runtime says the failure when it takes the request over
		response.catch(() => {});
		return { response, controller };
	};
	for (const group of JSON.parse(data.textContent || '[]') as (string | string[])[])
		if (Array.isArray(group) && !group.some(expired))
			parked.push({
				...send(group[0].slice(0, group[0].indexOf('?')), {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(group)
				}),
				batch: group,
				// oxlint-disable-next-line ogygia/ports -- this function's source is an inline head script (no imports, a fixed CSP hash)
				at: performance.now()
			});
		else
			for (const endpoint of ([] as string[]).concat(group)) {
				const exp = exp_of(endpoint);
				if (exp > 0 && exp < now - skew) continue;
				const url = new URL(endpoint, document.baseURI).href;
				parked.push({ ...send(url, {}), url });
			}
	(globalThis as Record<symbol, unknown>)[Symbol.for(key)] = parked;
}
