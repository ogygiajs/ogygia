import { decisions, type Decisions } from '@ogygia/machine';

/** What a request may do with the stored pages. */
export interface RequestPlan {
	/** Answer it from the page's stored copy when there is one. */
	serve: boolean;
	/** Its render may be stored (it opens the page's flight, and is watched for personal reads). */
	store: boolean;
	/** Dev: teach what a build would do with it, the verdict on its render (`verdict`) or the
	 *  visitor's credentials (`credentials`), which keep it per-request whatever it reads. */
	teach: 'verdict' | 'credentials' | null;
	/** Mark the render storable, as a build that may store it does: its holes are minted
	 *  prerender-grade, and the router leaves the page's `cache-control` to the verdict. */
	storable: boolean;
	/** Its render is the visitor's own, so it is stamped `private, no-store` when the app set no
	 *  `cache-control`: no shared cache keeps it either. */
	personal: boolean;
	/** A success is a write to the page: its stored copy is cleared before the answer goes out. */
	clears: boolean;
}

/** The request, as the plan reads it. */
export interface RequestInput {
	/** `get`; `head`, answered from the stored copy but never stored; `safe` for the other methods
	 *  that change nothing (OPTIONS, TRACE); `write`. */
	method: 'get' | 'head' | 'safe' | 'write';
	/** `page`: a request for the page's document. `data`: Kit's `__data.json` for it. `remote`: a
	 *  remote function call, which carries its page's URL but is not a request for the page.
	 *  `answer`: a router fetch answered in another form than the whole document. */
	kind: 'page' | 'data' | 'remote' | 'answer';
	/** The URL has a query string. */
	query: boolean;
	/** The response belongs to one browser (devtools switched on for it). */
	private: boolean;
	/** A prerender at build time. */
	building: boolean;
	/** The route's `config.postrender`. */
	route: 'off' | 'on' | 'with-credentials';
	/** The request carries a cookie or an `authorization` header. */
	credentials: boolean;
	/** `vite dev`: nothing is stored or served. */
	dev: boolean;
}

/**
 * The one place that decides what a request may do with the stored pages: read one, store its
 * render, or clear one. A GET or HEAD for the page's document is answered from its stored copy,
 * and only a GET stores (never OPTIONS, Kit's data request, a remote call, or a router answer);
 * only a write to the page clears it, and only when it succeeds (the response stage checks that).
 */
export const REQUESTS: Decisions<RequestInput, RequestPlan> = decisions({
	name: 'postrender request',
	inputs: {
		method: ['get', 'head', 'safe', 'write'],
		kind: ['page', 'data', 'remote', 'answer'],
		query: [false, true],
		private: [false, true],
		building: [false, true],
		route: ['off', 'on', 'with-credentials'],
		credentials: [false, true],
		dev: [false, true]
	} as const,
	refuse: (i) => (i.building && i.dev ? 'a prerender never runs on the dev server' : null),
	decide: (i): RequestPlan => {
		const looks =
			(i.method === 'get' || i.method === 'head') &&
			i.kind === 'page' &&
			!i.query &&
			!i.private &&
			!i.building &&
			i.route !== 'off';
		const reads = looks && i.method === 'get';
		const stores = reads && (i.route === 'with-credentials' || !i.credentials);
		const clears =
			i.method === 'write' && (i.kind === 'page' || i.kind === 'answer') && !i.building;
		const why_per_request = stores ? 'verdict' : 'credentials';
		if (i.dev)
			return {
				serve: false,
				store: false,
				teach: reads ? why_per_request : null,
				storable: stores,
				personal: false,
				clears
			};
		return {
			serve: looks,
			store: stores,
			teach: null,
			storable: stores,
			personal: reads && !stores,
			clears
		};
	}
});
