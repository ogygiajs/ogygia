/**
 * `emulate()` (§18.7, §24.2): an app's real edge half in front of its origin, on this machine. The
 * edge half runs on an emulated platform (the Workers globals and Cache API, the EdgeWorkers
 * request and response objects with node sub-requests, the CloudFront Functions runtime with a
 * KeyValueStore), over a CDN that keeps what the platform's key and lifetime say and purges by
 * tag. Origin runs behind a real `node:https` server that asks for a client certificate, and the
 * edge connects with `TEST_EDGE_CERT` (§10.5), so the app's `mtls({ pins: [TEST_EDGE_CERT.pin],
 * via: 'socket' })` proves the edge exactly as in production. A request sent to origin's port
 * without the certificate is one that skipped the edge: it is unproven.
 *
 * An edge given as source text runs in a VM context holding only its platform's globals, so a
 * Node-only API fails there. An edge given as a module object runs in this realm, with the
 * platform's globals installed while the emulator runs.
 *
 * The CDN's own API (purges, the config check, KeyValueStore publication) is answered in this
 * process's `fetch` while the emulator runs (./vendor-api.ts), so an origin that runs in this
 * process (adapter-node's `handler`, imported after `listen()`) purges the emulated CDN and passes
 * its target's check. So one emulator with an edge half runs at a time.
 */
import { Buffer } from 'node:buffer';
import { createHash, webcrypto } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { createContext, runInContext } from 'node:vm';
import { dedent } from '@ogygia/core/contract';
import { clock } from '@ogygia/machine';
import type { AkamaiRequest, AkamaiResponse } from '../edge/akamai.ts';
import type { WaitUntil } from '../edge/cloudflare-half.ts';
import { TEST_ORIGIN_CERT, type TestCert } from './cert.ts';
import { EdgeStore, lifetime_of, response_of } from './edge-store.ts';
import { vendor_api } from './vendor-api.ts';

/** The CDN an emulator stands for (§24.2). `rfc` and `hostile` run no edge half: a URL-keyed cache
 *  by the book, and one that ignores `Vary`, the query and the answer's lifetime. */
export type EmulatorProfile =
	| 'cloudflare'
	| 'cloudflare-workers-cache'
	| 'akamai'
	| 'cloudfront'
	| 'rfc'
	| 'hostile';

/** An origin as a Fetch handler; `platform.req` is the TLS request, as adapter-node hands it to
 *  the app, so `mtls({ via: 'socket' })` reads its certificate. */
export type FetchOrigin = (
	request: Request,
	platform: { readonly req: IncomingMessage }
) => Promise<Response>;
/** An origin as a Node handler (adapter-node's `handler`). */
export type NodeOrigin = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

export interface EmulateOptions {
	profile: EmulatorProfile;
	/** The edge half: a Worker module (`{ fetch }`), an EdgeWorker (`{ onClientRequest,
	 *  onClientResponse }`), or CloudFront Functions source text (`cloudfrontFunction()`'s, the
	 *  viewer-request one alone or `{ request, response }`); a Worker may be its bundle's text. */
	edge: unknown;
	origin: FetchOrigin | NodeOrigin;
	cert: TestCert;
}

/** A running emulator, for tests. */
export interface Emulator {
	/** The edge, as a browser reaches it. */
	readonly url: string;
	/** Origin itself: a request sent here directly carries no edge certificate. */
	readonly originUrl: string;
	/** What the CDN keeps. */
	readonly store: EdgeStore;
	/** The CloudFront KeyValueStore the function reads. */
	readonly kvs: Map<string, string>;
	/** A request through the edge. */
	fetch(input: string | Request, init?: RequestInit): Promise<Response>;
	/** The log lines the CDN recorded, in order (§17.9). */
	logs(): readonly string[];
	/** Resolves once the edge's work past its answers (`waitUntil`) has ended. */
	settled(): Promise<void>;
	close(): Promise<void>;
}

const EMULATOR_HEADER = 'x-og-emulator';
/** The response header whose tags a purge matches, per CDN: Cloudflare's put sets `Cache-Tag`,
 *  Akamai reads `Edge-Cache-Tag`, and the emulated CloudFront distribution's tag configuration
 *  names the header the postrender spec's examples give `cloudfront({ tagHeader })` (§11.2). */
const DEFAULT_TAG_HEADER: Readonly<Record<EmulatorProfile, string>> = {
	cloudflare: 'cache-tag',
	'cloudflare-workers-cache': 'cache-tag',
	akamai: 'edge-cache-tag',
	cloudfront: 'x-og-cache-tag',
	rfc: 'cache-tag',
	hostile: 'cache-tag'
};

let active: string | null = null;

/** The request a CDN sends origin for `request`, at `url` with `headers`: its body goes along. */
function forwarded(request: Request, url: string | URL, headers: Headers): Request {
	return request.body === null
		? new Request(url, { method: request.method, headers })
		: new Request(url, {
				method: request.method,
				headers,
				body: request.body,
				duplex: 'half'
			} as RequestInit);
}

/** Whether a CDN may answer `request` from its cache, or keep the answer: a read, never a write. */
const cacheable = (request: Request): boolean =>
	request.method === 'GET' || request.method === 'HEAD';

/** Reads a Node request as a Fetch request at `url`. */
function to_request(req: IncomingMessage, url: string): Request {
	const headers = new Headers();
	for (let i = 0; i < req.rawHeaders.length; i += 2)
		headers.append(req.rawHeaders[i]!, req.rawHeaders[i + 1]!);
	const body =
		req.method === 'GET' || req.method === 'HEAD'
			? null
			: (Readable.toWeb(req) as unknown as ReadableStream<Uint8Array>);
	return new Request(url, {
		method: req.method,
		headers,
		body,
		redirect: 'manual',
		...(body === null ? {} : { duplex: 'half' })
	} as RequestInit);
}

/** Writes a Fetch response to a Node response. */
async function write(res: ServerResponse, answer: Response): Promise<void> {
	const headers: Record<string, string | string[]> = {};
	for (const [k, v] of answer.headers) if (k !== 'set-cookie') headers[k] = v;
	const cookies = answer.headers.getSetCookie();
	if (cookies.length) headers['set-cookie'] = cookies;
	res.writeHead(answer.status, headers);
	if (answer.body === null) {
		res.end();
		return;
	}
	for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
	res.end();
}

const listening = (server: http.Server, port: number): Promise<number> =>
	new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
	});

const closed = (server: http.Server): Promise<void> =>
	new Promise((resolve) => {
		server.closeAllConnections();
		server.close(() => resolve());
	});

/** Origin behind `node:https` that asks for (and does not require) a client certificate. */
function origin_server(o: EmulateOptions): https.Server {
	return https.createServer(
		{
			key: TEST_ORIGIN_CERT.key,
			cert: TEST_ORIGIN_CERT.cert,
			ca: [o.cert.ca],
			requestCert: true,
			rejectUnauthorized: false
		},
		(req, res) => {
			if (o.origin.length >= 3) {
				(o.origin as NodeOrigin)(req, res, () => {
					res.statusCode = 404;
					res.end();
				});
				return;
			}
			const url = `https://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`;
			(o.origin as FetchOrigin)(to_request(req, url), { req })
				.then((answer) => write(res, answer))
				.catch((error: unknown) => {
					console.error('emulate: the origin handler threw', error);
					if (!res.headersSent) res.writeHead(500);
					res.end();
				});
		}
	);
}

/** Sends `request` to origin over TLS with the edge's client certificate (or none). */
export function to_origin(
	request: Request,
	port: number,
	ca: string,
	cert: TestCert | null,
	signal?: AbortSignal
): Promise<Response> {
	const url = new URL(request.url);
	return new Promise((resolve, reject) => {
		const headers: Record<string, string | string[]> = {};
		for (const [k, v] of request.headers) headers[k] = v;
		headers.host = url.host;
		const out = https.request(
			{
				host: '127.0.0.1',
				port,
				servername: 'localhost',
				method: request.method,
				path: url.pathname + url.search,
				headers,
				ca: [ca],
				...(cert ? { cert: cert.cert, key: cert.key } : {}),
				signal
			},
			(res) => {
				const h = new Headers();
				for (let i = 0; i < res.rawHeaders.length; i += 2)
					h.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
				const status = res.statusCode ?? 502;
				const empty = status === 204 || status === 304 || request.method === 'HEAD';
				resolve(
					new Response(
						empty ? null : (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>),
						{ status, headers: h }
					)
				);
			}
		);
		out.on('error', reject);
		if (request.body === null) out.end();
		else
			Readable.fromWeb(request.body as never)
				.pipe(out)
				.on('error', reject);
	});
}

/** The Workers globals an edge bundle sees (§24.2: nothing Node's). */
function worker_globals(
	fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
	caches: unknown,
	console_: Pick<Console, 'log' | 'error' | 'warn'>
): Record<string, unknown> {
	return {
		fetch,
		caches,
		console: console_,
		Request,
		Response,
		Headers,
		URL,
		URLSearchParams,
		ReadableStream,
		WritableStream,
		TransformStream,
		TextEncoder,
		TextDecoder,
		AbortController,
		AbortSignal,
		crypto: webcrypto,
		atob,
		btoa,
		structuredClone,
		setTimeout,
		clearTimeout,
		queueMicrotask,
		Promise,
		Symbol
	};
}

/** A Worker bundle's text, run in a VM context: its default export. */
function worker_of(source: string, globals: Record<string, unknown>): unknown {
	const body = source
		.replace(/\bexport\s+default\s+/, 'return ')
		.replace(/\bexport\s*\{\s*([\w$]+)\s+as\s+default\s*\};?/, 'return $1;');
	const ctx = createContext({ ...globals, globalThis: undefined });
	runInContext('globalThis = this;', ctx);
	return runInContext(
		dedent`
			(function () {
			${body}
			})()
		`,
		ctx
	);
}

type Runner = (request: Request) => Promise<{ res: Response; note: string }>;

interface Platform {
	readonly run: Runner;
	readonly install?: () => () => void;
}

const header_record = (h: Headers): Record<string, { value: string }> => {
	const out: Record<string, { value: string }> = {};
	for (const [k, v] of h) out[k] = { value: v };
	return out;
};

/** The emulator, started: the edge on `port` (0: any), origin on a port of its own. */
export async function start_emulator(
	o: EmulateOptions & {
		/** The response header a CloudFront distribution's tag configuration reads (its target's
		 *  `caps.tags.header`). */
		readonly tagHeader?: string;
	},
	port = 0
): Promise<Emulator> {
	// Everything this process's code reaches through `fetch` is in place before the first await:
	// an app whose handler is imported right after `listen()` calls the CDN's API at its setup.
	const origin = origin_server(o);
	let origin_port = 0;
	const lines: string[] = [];
	const pending = new Set<Promise<unknown>>();
	const kvs = new Map<string, string>();
	const store = new EdgeStore(() => clock.wall(), o.tagHeader ?? DEFAULT_TAG_HEADER[o.profile]);
	const real_fetch = globalThis.fetch;
	const proved = (request: Request) => to_origin(request, origin_port, o.cert.ca, o.cert);
	const bound = Promise.withResolvers<string>();
	// oxlint-disable-next-line ogygia/no-silent-failures -- a listen error is thrown by this function; each API call that awaits the address rejects with it too
	bound.promise.catch(() => {});
	const api = vendor_api(o.profile, { store, kvs, cert: o.cert, host: () => bound.promise });
	/** A request this process sends out: the CDN's API answered here, the rest to the network. */
	const outward = (request: Request): Promise<Response> => api?.(request) ?? real_fetch(request);
	// (the console as it is now: an in-realm Worker's `console.log` is this one, installed below)
	const log = console.log.bind(console);
	const console_ = {
		log: (...a: unknown[]) => {
			const s = a.map(String).join(' ');
			if (s.startsWith('og1')) lines.push(s);
			else log(...a);
		},
		error: (...a: unknown[]) => console.error(...a),
		warn: (...a: unknown[]) => console.warn(...a)
	};

	const platform = ((): Platform => {
		switch (o.profile) {
			case 'cloudflare':
			case 'cloudflare-workers-cache':
				return cloudflare_platform(o.edge, store, proved, outward, console_, pending);
			case 'akamai':
				return akamai_platform(o.edge, store, proved, lines);
			case 'cloudfront':
				return cloudfront_platform(o.edge, store, proved, kvs, lines);
			case 'rfc':
			case 'hostile':
				return tier_platform(o.profile, store, proved);
		}
	})();

	/** The CDN's API in this process's fetch, then the edge's own globals (a Worker's fetch, which
	 *  answers the API too, replaces it). */
	const install_api = (): (() => void) => {
		const g = globalThis as { fetch: typeof fetch };
		const saved = g.fetch;
		g.fetch = (input, init) => outward(new Request(input, init));
		return () => {
			g.fetch = saved;
		};
	};
	const install =
		api === null && platform.install === undefined
			? undefined
			: () => {
					const undo = [api === null ? null : install_api(), platform.install?.() ?? null];
					return () => {
						for (const u of undo.reverse()) u?.();
					};
				};
	const in_realm = install !== undefined;
	if (in_realm && active !== null)
		throw new TypeError(
			`emulate: another emulator (${active}) holds this process's fetch and globals; close it first`
		);
	const uninstall = install?.();
	if (in_realm) active = o.profile;
	origin_port = await listening(origin as unknown as http.Server, 0);

	const handle = async (request: Request): Promise<Response> => {
		const { res, note } = await platform.run(request);
		const headers = new Headers(res.headers);
		headers.set(EMULATOR_HEADER, note);
		return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
	};

	const edge = http.createServer((req, res) => {
		const url = `http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`;
		handle(to_request(req, url))
			.then((answer) => write(res, answer))
			.catch((error: unknown) => {
				console.error('emulate: the edge failed', error);
				if (!res.headersSent) res.writeHead(502);
				res.end();
			});
	});
	const edge_port = await listening(edge, port).catch((error: unknown) => {
		bound.reject(error);
		uninstall?.();
		if (in_realm) active = null;
		throw error;
	});
	const url = `http://localhost:${edge_port}`;
	bound.resolve(`localhost:${edge_port}`);
	return {
		url,
		originUrl: `https://localhost:${origin_port}`,
		store,
		kvs,
		fetch: (input, init) => {
			const r = new Request(typeof input === 'string' ? new URL(input, url) : input, init);
			return handle(r);
		},
		logs: () => [...lines],
		async settled() {
			while (pending.size > 0) await Promise.allSettled(pending);
		},
		async close() {
			while (pending.size > 0) await Promise.allSettled(pending);
			await Promise.all([closed(edge), closed(origin as unknown as http.Server)]);
			uninstall?.();
			if (in_realm) active = null;
		}
	};
}

/** `emulate()` as an app's `scripts/edge-local.ts` runs it (§18.7). */
export function emulate(o: EmulateOptions): {
	listen(port: number): void;
	logs(): readonly string[];
} {
	let running: Emulator | null = null;
	return {
		listen(port) {
			start_emulator(o, port).then(
				(e) => {
					running = e;
					console.log(`emulate: ${o.profile} edge on ${e.url}, origin on ${e.originUrl}`);
				},
				(error: unknown) => {
					console.error(`emulate: the ${o.profile} edge could not start on port ${port}`, error);
					process.exitCode = 1;
				}
			);
		},
		logs: () => running?.logs() ?? []
	};
}

// ── Cloudflare: the Workers globals, the Cache API, the zone's purge API ──────────────────────

function cloudflare_platform(
	edge: unknown,
	store: EdgeStore,
	proved: (r: Request) => Promise<Response>,
	outward: (request: Request) => Promise<Response>,
	console_: Pick<Console, 'log' | 'error' | 'warn'>,
	pending: Set<Promise<unknown>>
): Platform {
	const cache = {
		async match(input: RequestInfo | URL): Promise<Response | undefined> {
			const k = store.get(String(input instanceof Request ? input.url : input));
			if (k) store.hits++;
			else store.misses++;
			return k && response_of(k);
		},
		async put(input: RequestInfo | URL, res: Response): Promise<void> {
			const seconds = lifetime_of(res.headers, ['cache-control']);
			if (seconds === null) return;
			await store.put(String(input instanceof Request ? input.url : input), res, seconds);
		},
		async delete(input: RequestInfo | URL): Promise<boolean> {
			return store.delete(String(input instanceof Request ? input.url : input));
		}
	};
	const caches = { default: cache };
	/** The Worker's fetch: the half's origin fetch (it carries `og-key`) over the zone's AOP
	 *  certificate; the zone's API answered here; anything else, the network. */
	const worker_fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const request = new Request(input, init);
		if (request.headers.has('og-key')) return proved(request);
		return outward(request);
	};
	const globals = worker_globals(worker_fetch, caches, console_);
	const worker = (typeof edge === 'string' ? worker_of(edge, globals) : edge) as {
		fetch(request: Request, env: unknown, ctx: WaitUntil): Promise<Response>;
	};
	if (typeof worker?.fetch !== 'function')
		throw new TypeError('emulate: a Cloudflare edge is a Worker module, `{ fetch }`');
	let ray = 0;
	const run: Runner = async (request) => {
		const headers = new Headers(request.headers);
		headers.set('cf-ray', `${(++ray).toString(16).padStart(16, '0')}-EMU`);
		const before = store.hits;
		const res = await worker.fetch(
			new Request(request, { headers }),
			{},
			{
				waitUntil(p) {
					const q = Promise.resolve(p).finally(() => pending.delete(q));
					pending.add(q);
				}
			}
		);
		return { res, note: store.hits > before ? 'hit' : 'miss' };
	};
	if (typeof edge === 'string') return { run };
	return {
		run,
		install() {
			const g = globalThis as Record<string, unknown>;
			const saved = { fetch: g.fetch, caches: g.caches, log: console.log };
			g.fetch = worker_fetch;
			g.caches = caches;
			console.log = console_.log;
			return () => {
				g.fetch = saved.fetch;
				g.caches = saved.caches;
				console.log = saved.log;
			};
		}
	};
}

// ── Akamai: EdgeWorkers objects, node sub-requests, the key variable, Edge-Control ────────────

const AKAMAI_PLATFORM = Symbol.for('ogygia.edge.akamai');

function akamai_platform(
	edge: unknown,
	store: EdgeStore,
	proved: (r: Request) => Promise<Response>,
	lines: string[]
): Platform {
	const ew = edge as {
		onClientRequest(r: AkamaiRequest): Promise<void>;
		onClientResponse(r: AkamaiRequest, s: AkamaiResponse): Promise<void> | void;
	};
	if (typeof ew?.onClientRequest !== 'function' || typeof ew.onClientResponse !== 'function')
		throw new TypeError(
			'emulate: an Akamai edge is an EdgeWorker, `{ onClientRequest, onClientResponse }`'
		);
	let base = '';
	/** A node sub-request: through this CDN, cached as its answer says. */
	const httpRequest = async (url: string) => {
		const at = new URL(url, base).toString();
		let k = store.get(`sub ${at}`);
		if (k === undefined) {
			const res = await proved(new Request(at));
			const seconds = lifetime_of(res.headers, ['edge-control', 'cache-control']);
			if (seconds !== null) await store.put(`sub ${at}`, res.clone(), seconds);
			k = {
				status: res.status,
				headers: [...res.headers],
				body: new Uint8Array(),
				until: 0,
				tags: []
			};
		}
		const h = new Headers(k.headers.map(([n, v]): [string, string] => [n, v]));
		return {
			status: k.status,
			getHeader: (n: string) => (h.has(n) ? [h.get(n)!] : null)
		};
	};
	const logger = { log: (f: string, ...a: unknown[]) => lines.push(f.replace('%s', String(a[0]))) };
	const run: Runner = async (request) => {
		const url = new URL(request.url);
		base = url.origin;
		const headers = new Headers(request.headers);
		const vars = new Map<string, string>();
		const keyed: string[] = [];
		const req: AkamaiRequest = {
			host: url.host,
			path: url.pathname,
			query: url.search.slice(1),
			getHeaders: () => {
				const out: Record<string, string[]> = {};
				for (const [k, v] of headers) out[k] = [v];
				return out;
			},
			getHeader: (n) => (headers.has(n) ? [headers.get(n)!] : null),
			setHeader: (n, v) => headers.set(n, v),
			removeHeader: (n) => headers.delete(n),
			setVariable: (n, v) => {
				vars.set(n, v);
			},
			getVariable: (n) => vars.get(n),
			cacheKey: {
				includeVariable: (n) => {
					keyed.push(n);
				}
			}
		};
		await ew.onClientRequest(req);
		const key = `${url.pathname}${url.search} ${keyed.map((n) => vars.get(n) ?? '').join(' ')}`;
		const bypass = vars.get('PMUSER_OG_BYPASS') === '1' || !cacheable(request);
		let res: Response;
		let note = 'miss';
		const k = bypass ? undefined : store.get(key);
		if (k) {
			store.hits++;
			res = response_of(k);
			note = 'hit';
		} else {
			store.misses++;
			res = await proved(forwarded(request, request.url, headers));
			const seconds = bypass ? null : lifetime_of(res.headers, ['edge-control', 'cache-control']);
			if (seconds !== null && !res.headers.has('set-cookie')) {
				await store.put(key, res.clone(), seconds);
			}
		}
		const out = new Headers(res.headers);
		const resp: AkamaiResponse = {
			getHeaders: () => {
				const o: Record<string, string[]> = {};
				for (const [n, v] of out) o[n] = [v];
				return o;
			},
			getHeader: (n) => (out.has(n) ? [out.get(n)!] : null),
			setHeader: (n, v) => out.set(n, v),
			addHeader: (n, v) => out.append(n, v),
			removeHeader: (n) => out.delete(n)
		};
		await ew.onClientResponse(req, resp);
		// DataStream's custom field: the record the half set (§17.9)
		const view = vars.get('PMUSER_OG_VIEW');
		if (view !== undefined) lines.push(view);
		return { res: new Response(res.body, { status: res.status, headers: out }), note };
	};
	return {
		run,
		install() {
			const g = globalThis as Record<symbol, unknown>;
			const saved = g[AKAMAI_PLATFORM];
			g[AKAMAI_PLATFORM] = { httpRequest, logger };
			return () => {
				g[AKAMAI_PLATFORM] = saved;
			};
		}
	};
}

// ── CloudFront: the functions' runtime, the KeyValueStore, the cache policy's og-key ──────────

type CfFunction = (event: unknown) => unknown;

function cloudfront_function(
	source: string,
	kvs: Map<string, string>,
	lines: string[]
): CfFunction {
	const cf = {
		kvs: () => ({
			get: async (k: string) =>
				kvs.has(k) ? kvs.get(k)! : Promise.reject(new Error(`the key ${k} is not in the store`))
		}),
		logCustomData: (s: string) => {
			lines.push(s);
		}
	};
	const body = source.replace(/^import .*$/gm, '');
	const ctx = createContext({ cf, crypto: { createHash }, Buffer, console });
	return runInContext(`${body}\nhandler;`, ctx) as CfFunction;
}

function cloudfront_platform(
	edge: unknown,
	store: EdgeStore,
	proved: (r: Request) => Promise<Response>,
	kvs: Map<string, string>,
	lines: string[]
): Platform {
	const src =
		typeof edge === 'string'
			? { request: edge }
			: (edge as { request?: string; response?: string });
	if (typeof src?.request !== 'string')
		throw new TypeError(
			"emulate: a CloudFront edge is `cloudfrontFunction()`'s text, or `{ request, response }`"
		);
	const viewer_request = cloudfront_function(src.request, kvs, lines);
	const viewer_response = src.response ? cloudfront_function(src.response, kvs, lines) : null;
	let n = 0;
	const run: Runner = async (request) => {
		const url = new URL(request.url);
		const qs: Record<string, { value: string; multiValue?: { value: string }[] }> = {};
		for (const k of new Set(url.searchParams.keys())) {
			const all = url.searchParams.getAll(k);
			qs[k] = {
				value: all[0]!,
				...(all.length > 1 ? { multiValue: all.map((value) => ({ value })) } : {})
			};
		}
		// a viewer request always names its host
		const viewer = header_record(request.headers);
		viewer.host ??= { value: url.host };
		const event = {
			request: { uri: url.pathname, headers: viewer, querystring: qs },
			context: { requestId: `EMU${(++n).toString(36).padStart(8, '0')}` }
		};
		const r = (await viewer_request(event)) as typeof event.request;
		const search = new URLSearchParams();
		for (const [k, q] of Object.entries(r.querystring))
			for (const v of q.multiValue?.map((m) => m.value) ?? [q.value]) search.append(k, v);
		const target = new URL(r.uri, url.origin);
		target.search = search.toString();
		const headers = new Headers();
		for (const [k, v] of Object.entries(r.headers)) if (v) headers.set(k, v.value);
		// the distribution's cache policy keys on og-key (§8.3)
		const key = `${target.pathname}${target.search} ${headers.get('og-key') ?? ''}`;
		let res: Response;
		let note = 'miss';
		const k = cacheable(request) ? store.get(key) : undefined;
		if (k) {
			store.hits++;
			res = response_of(k);
			note = 'hit';
		} else {
			store.misses++;
			res = await proved(forwarded(request, target, headers));
			const seconds = cacheable(request) ? lifetime_of(res.headers, ['cache-control']) : null;
			if (seconds !== null && !res.headers.has('set-cookie'))
				await store.put(key, res.clone(), seconds);
		}
		if (viewer_response === null) return { res, note };
		const ev = {
			request: { headers: r.headers },
			response: { statusCode: res.status, headers: header_record(res.headers) }
		};
		const out = (await viewer_response(ev)) as typeof ev.response;
		const h = new Headers();
		for (const [name, v] of Object.entries(out.headers)) if (v) h.set(name, v.value);
		return { res: new Response(res.body, { status: res.status, headers: h }), note };
	};
	return { run };
}

// ── A URL-keyed tier with no edge half (`rfc`, `hostile`) ─────────────────────────────────────

function tier_platform(
	profile: 'rfc' | 'hostile',
	store: EdgeStore,
	proved: (r: Request) => Promise<Response>
): Platform {
	const varied = new Map<string, string[]>();
	const run: Runner = async (request) => {
		const url = new URL(request.url);
		const base = profile === 'hostile' ? url.pathname : url.pathname + url.search;
		const names = profile === 'rfc' ? (varied.get(base) ?? []) : [];
		const key = `${base} ${names.map((n) => request.headers.get(n) ?? '').join(' ')}`;
		const k = request.method === 'GET' ? store.get(key) : undefined;
		if (k) {
			store.hits++;
			return { res: response_of(k), note: 'hit' };
		}
		store.misses++;
		const res = await proved(request);
		const seconds = profile === 'hostile' ? 3600 : lifetime_of(res.headers, ['cache-control']);
		if (request.method === 'GET' && seconds !== null && res.status < 500) {
			if (profile === 'rfc') {
				const vary = (res.headers.get('vary') ?? '')
					.split(',')
					.map((v) => v.trim().toLowerCase())
					.filter(Boolean);
				if (vary.includes('*')) return { res, note: 'miss' };
				varied.set(base, vary);
				const at = `${base} ${vary.map((n) => request.headers.get(n) ?? '').join(' ')}`;
				await store.put(at, res.clone(), seconds);
			} else await store.put(key, res.clone(), seconds);
		}
		return { res, note: 'miss' };
	};
	return { run };
}
