/**
 * What a request may do before its render (§5.1): one `decisions()` table, every row listed and
 * snapshotted (test/request.test.ts).
 *
 * @packageDocumentation
 */
import { decisions, type Decisions } from '@ogygia/machine';

export interface RequestInput {
	method: 'get' | 'head' | 'safe' | 'write';
	kind: 'page' | 'data' | 'answer' | 'remote' | 'hole' | 'node';
	query: 'none' | 'listed' | 'other';
	private: boolean;
	building: boolean;
	route: 'off' | 'on' | 'with-credentials';
	form: boolean;
	credentials: boolean;
	bypass: boolean;
	dev: boolean;
}

export interface RequestPlan {
	/** Look the request up in the store, and answer a hit. */
	serve: boolean;
	/** Keep the render. */
	store: boolean;
	/** Answer a node answer and nothing else. */
	node: boolean;
	/** A write: evict the page it wrote to. */
	clears: boolean;
	/** Dev: run the verdict and say it, never store or serve. */
	teach: 'verdict' | 'credentials' | null;
	/** Core's `facts.storable`. */
	storable: boolean;
	/** `private, no-store` when the app set nothing. */
	personal: boolean;
}

export const REQUEST: Decisions<RequestInput, RequestPlan> = decisions({
	name: 'postrender request',
	inputs: {
		method: ['get', 'head', 'safe', 'write'],
		kind: ['page', 'data', 'answer', 'remote', 'hole', 'node'],
		query: ['none', 'listed', 'other'],
		private: [false, true],
		building: [false, true],
		route: ['off', 'on', 'with-credentials'],
		form: [false, true],
		credentials: [false, true],
		bypass: [false, true],
		dev: [false, true]
	} as const,
	refuse: (i) => {
		if (i.building && i.dev) return 'a prerender never runs on the dev server';
		if (i.kind === 'node' && i.method !== 'get') return 'an edge node read is always a GET';
		return null;
	},
	decide: (i): RequestPlan => {
		const node = i.kind === 'node' && !i.dev;
		const looks =
			(i.method === 'get' || i.method === 'head') &&
			(i.kind === 'page' ||
				i.kind === 'data' ||
				i.kind === 'answer' ||
				i.kind === 'hole' ||
				i.kind === 'remote') &&
			i.query !== 'other' &&
			!i.private &&
			!i.building &&
			!i.bypass &&
			i.route !== 'off' &&
			(i.kind === 'hole' || i.kind === 'remote' || i.form);
		const stores =
			looks && i.method === 'get' && (i.route === 'with-credentials' || !i.credentials);
		const clears =
			i.method === 'write' && (i.kind === 'page' || i.kind === 'answer') && !i.building;
		const why = stores ? 'verdict' : 'credentials';
		if (i.dev)
			return {
				serve: false,
				store: false,
				node: false,
				clears,
				teach: looks && i.method === 'get' ? why : null,
				storable: stores,
				personal: false
			};
		if (node)
			return {
				serve: false,
				store: false,
				node: true,
				clears: false,
				teach: null,
				storable: false,
				personal: false
			};
		const get = i.method === 'get' || i.method === 'head';
		return {
			serve: looks,
			store: stores,
			node: false,
			clears,
			teach: null,
			storable: stores,
			personal: (looks && i.method === 'get' && !stores) || (i.bypass && get)
		};
	}
});

/** A request's method, as the table reads it. */
export function method_of(method: string): RequestInput['method'] {
	const m = method.toUpperCase();
	if (m === 'GET') return 'get';
	if (m === 'HEAD') return 'head';
	if (m === 'OPTIONS' || m === 'TRACE') return 'safe';
	return 'write';
}
