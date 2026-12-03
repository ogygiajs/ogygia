/**
 * THE EARLY START OF A HOLE THAT LOADS AT ONCE. A `defer: 'load'` hole's request starts during the
 * HTML parse, before the runtime is in, so its answer is on its way when the hole wakes. The page's
 * head carries one data block (the endpoints, JSON: no CSP allowance needed) and one inline script
 * that is the same bytes on every page ({@link start_early_holes}): it sends the requests the
 * runtime would (the holes a batch can carry in its batches, ./runtime/frame-nav.ts; each other hole
 * alone, ./runtime/hole-fetch.ts) and parks them on one global. One batch is one pass through the
 * app's handle chain and one page-facts lookup for all of its holes. The runtime takes the requests
 * over in the frame store (./runtime/early-holes.ts), so each hole is asked for once. (A `<link rel="preload" as="fetch">` did the early start before:
 * WebKit never hands one to a later `fetch()`, and every hole was asked for, and rendered, twice
 * there: #404.)
 *
 * The script never changes, so its hash is a constant: a policy that would block it gets that hash
 * (./server/early-holes-csp.ts, computed from the text ./early-holes-head.ts writes). Universal and
 * import-free: the runtime reads the global through it.
 */

/** The id of the head's data block: the `load` holes' endpoints, as rendered. */
export const EARLY_HOLES_ID = 'ogygia-early-holes';

/** The `Symbol.for` name of the global the script parks its requests on (a list of
 *  {@link EarlyHole}), until the runtime takes them over. */
export const EARLY_HOLES_KEY = 'ogygia.early-holes';

/** One request the head started: the `fetch` and the controller that cancels it (what takes it over
 *  owns it). A hole's own GET carries its endpoint, resolved (`url`); a batch POST carries the
 *  endpoints it asks for, as rendered (`batch`), and `url` is the path it went to. */
export type EarlyHole = {
	url: string;
	response: Promise<Response>;
	controller: AbortController;
	batch?: string[];
};

/**
 * The early start, run inline in the head (`script()` writes its source: self-contained, browser
 * globals only). Each endpoint in the data block is resolved against the document's base, as the
 * runtime resolves it, and asked for once. The holes the runtime would batch go in the batches it
 * would send, byte for byte (./runtime/frame-nav.ts `send_batches`, and `joins_batch` for which
 * hole may ride one: test/browser/early-holes.test.ts), so one request asks for them all; the rest
 * go alone. A request that fails is the runtime's to say when it takes it over: the park only keeps
 * its rejection from reading as unhandled.
 */
export function start_early_holes(id: string, key: string): void {
	const data = document.getElementById(id);
	if (!data) return;
	const parked: EarlyHole[] = [];
	const asked = new Set<string>();
	const by_path = new Map<string, string[]>();
	const alone: string[] = [];
	const send = (url: string, init: RequestInit, batch?: string[]) => {
		const controller = new AbortController();
		// oxlint-disable-next-line ogygia/ports -- this function's source is an inline head script (no imports, a fixed CSP hash)
		const response = fetch(url, { ...init, credentials: 'same-origin', signal: controller.signal });
		// oxlint-disable-next-line ogygia/no-silent-failures -- the runtime says the failure when it takes the request over
		response.catch(() => {});
		parked.push(batch ? { url, response, controller, batch } : { url, response, controller });
	};
	for (const endpoint of JSON.parse(data.textContent || '[]') as string[]) {
		const url = new URL(endpoint, document.baseURI).href;
		if (asked.has(url)) continue;
		asked.add(url);
		const exp = Number(new URL(url).searchParams.get('exp'));
		// oxlint-disable-next-line ogygia/ports -- this function's source is an inline head script (no imports, a fixed CSP hash)
		const expired = exp > 0 && exp <= Date.now() / 1000 + 300;
		if (!/[?&]id=/.test(endpoint) || endpoint.includes('&ttl=') || expired) {
			alone.push(endpoint);
			continue;
		}
		const path = endpoint.slice(0, endpoint.indexOf('?'));
		const same = by_path.get(path);
		if (same) same.push(endpoint);
		else by_path.set(path, [endpoint]);
	}
	for (const [path, list] of by_path) {
		if (list.length < 2) alone.push(...list);
		else
			for (let i = 0; i < list.length; i += 32) {
				const batch = list.slice(i, i + 32);
				send(
					path,
					{
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(batch)
					},
					batch
				);
			}
	}
	for (const endpoint of alone) send(new URL(endpoint, document.baseURI).href, {});
	(globalThis as Record<symbol, unknown>)[Symbol.for(key)] = parked;
}
