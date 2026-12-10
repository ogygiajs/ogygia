// The EDGE EMULATOR: the shared fake CDN (`@ogygia/tooling/cdn`) behind a real HTTP port, worn with
// a CDN's profile AND that CDN's REAL purge API surface, so ogygia's actual EdgeAdapters run against
// it UNCHANGED, signing included (auth is verified structurally). Chainable: user → akamai-emu →
// cloudfront-emu → origin (the app topology). Every response is stamped `x-edge-<name>: hit|miss`,
// and `/__edge/state` exposes keys/hits/misses/purge-log for deck assertions. Failure injection via
// `POST /__edge/fail { mode: 'purge-500' | 'none' }`.
import http from 'node:http';
import { FakeCdn, type Origin } from '@ogygia/tooling/cdn';

// Hoisted auth-structure checks — the REAL adapters must produce these shapes.
const EDGEGRID_AUTH_RE =
	/^EG1-HMAC-SHA256 client_token=[^;]+;access_token=[^;]+;timestamp=\d{8}T\d\d:\d\d:\d\d\+0000;nonce=[0-9a-f-]{36};signature=[A-Za-z0-9+/=]+$/;
const SIGV4_AUTH_RE =
	/^AWS4-HMAC-SHA256 Credential=[^/]+\/\d{8}\/us-east-1\/cloudfront\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/;
const CF_PATH_RE = /<Path>([^<]+)<\/Path>/g;

export interface PurgeLogEntry {
	kind: 'url' | 'tag' | 'path';
	value: string;
	auth_ok: boolean;
}

export interface EdgeEmulator {
	name: string;
	port: number;
	base: string;
	state(): { keys: string[]; hits: number; misses: number; purges: PurgeLogEntry[] };
	close(): Promise<void>;
}

/** Headers worth forwarding downstream from an upstream response. */
const FORWARD_HEADERS = [
	'age',
	'content-type',
	'cache-control',
	'surrogate-control',
	'location',
	'edge-cache-tag',
	'set-cookie',
	'x-ogygia-postrender'
];

/** The request headers an edge sends on to its origin. */
const ORIGIN_HEADERS = ['cookie', 'origin', 'content-type'];

export function start_edge_emulator(options: {
	name: 'akamai' | 'cloudfront';
	port: number;
	upstream: string;
}): Promise<EdgeEmulator> {
	const { name, port, upstream } = options;
	// the origin's per-request debug header describes the fetch that filled the cache: replayed on a
	// hit it would read as "the origin stored again"
	const cdn = new FakeCdn(name, { now: Date.now, drop_stored: ['x-ogygia-postrender'] });
	const purges: PurgeLogEntry[] = [];

	const state = () => ({
		keys: cdn.paths(),
		hits: cdn.hits,
		misses: cdn.misses,
		purges
	});

	const read_body = (req: http.IncomingMessage): Promise<Buffer> =>
		new Promise((resolve, reject) => {
			const chunks: Buffer[] = [];
			req.on('data', (c) => chunks.push(c));
			req.on('end', () => resolve(Buffer.concat(chunks)));
			req.on('error', reject);
		});

	const origin: Origin = async (request) => {
		const headers = new Headers();
		for (const h of ORIGIN_HEADERS) {
			const v = request.headers.get(h);
			if (v !== null) headers.set(h, v);
		}
		const res = await fetch(request.url, {
			method: request.method,
			headers,
			body: request.body === null ? undefined : await request.arrayBuffer(),
			redirect: 'manual',
			signal: AbortSignal.timeout(10_000)
		});
		const out = new Headers();
		for (const h of FORWARD_HEADERS) {
			const v = res.headers.get(h);
			if (v !== null) out.set(h, v);
		}
		const body = await res.arrayBuffer();
		return new Response(body.byteLength === 0 ? null : body, {
			status: res.status,
			headers: out
		});
	};

	const server = http.createServer(async (req, res) => {
		const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
		const reply = (status: number, type: string, body: string) => {
			res.writeHead(status, { 'content-type': type });
			res.end(body);
		};

		// ── harness endpoints ────────────────────────────────────────────────────────────────
		if (url.pathname === '/__edge/state') {
			reply(200, 'application/json', JSON.stringify({ name, ...state(), esi: cdn.includes }));
			return;
		}
		if (url.pathname === '/__edge/fail' && req.method === 'POST') {
			const body = JSON.parse(String(await read_body(req)) || '{}');
			cdn.fail_purges(body.mode === 'purge-500');
			reply(200, 'application/json', '{"ok":true}');
			return;
		}

		// ── the REAL purge API surfaces ──────────────────────────────────────────────────────
		if (name === 'akamai' && url.pathname.startsWith('/ccu/v3/invalidate/')) {
			const auth_ok = EDGEGRID_AUTH_RE.test(req.headers.authorization ?? '');
			const body = JSON.parse(String(await read_body(req)) || '{}') as { objects?: string[] };
			if (!auth_ok) {
				purges.push({ kind: 'url', value: '(bad auth)', auth_ok: false });
				reply(401, 'application/json', '{"detail":"bad EdgeGrid auth"}');
				return;
			}
			const is_tag = url.pathname.includes('/invalidate/tag');
			for (const obj of body.objects ?? []) {
				const value = is_tag || !obj.startsWith('http') ? obj : new URL(obj).pathname;
				if (!cdn.purge(is_tag ? { tag: value } : { path: value })) {
					reply(500, 'application/json', '{"detail":"injected failure"}');
					return;
				}
				purges.push({ kind: is_tag ? 'tag' : 'url', value, auth_ok });
			}
			reply(201, 'application/json', '{"httpStatus":201,"detail":"queued"}');
			return;
		}
		if (
			name === 'cloudfront' &&
			/\/\d{4}-\d\d-\d\d\/distribution\/[^/]+\/invalidation$/.test(url.pathname)
		) {
			const auth_ok = SIGV4_AUTH_RE.test(req.headers.authorization ?? '');
			const body = String(await read_body(req));
			if (!auth_ok) {
				purges.push({ kind: 'path', value: '(bad auth)', auth_ok: false });
				reply(403, 'text/xml', '<Error>bad SigV4 auth</Error>');
				return;
			}
			for (const [, path] of body.matchAll(CF_PATH_RE)) {
				if (!cdn.purge({ path: path! })) {
					reply(500, 'text/xml', '<Error>injected failure</Error>');
					return;
				}
				purges.push({ kind: 'path', value: path!, auth_ok });
			}
			reply(201, 'text/xml', '<Invalidation><Status>InProgress</Status></Invalidation>');
			return;
		}

		// ── the CDN data path ────────────────────────────────────────────────────────────────
		const headers = new Headers();
		for (const h of ORIGIN_HEADERS) {
			const v = req.headers[h];
			if (v !== undefined) headers.set(h, String(v));
		}
		const method = req.method ?? 'GET';
		const request = new Request(upstream + (req.url ?? '/'), {
			method,
			headers,
			// Uint8Array, not Buffer — Node's TS lib doesn't admit Buffer as BodyInit.
			body: method === 'GET' || method === 'HEAD' ? undefined : new Uint8Array(await read_body(req))
		});
		let served: Awaited<ReturnType<FakeCdn['serve']>>;
		try {
			served = await cdn.serve(request, origin);
		} catch {
			res.writeHead(502, { [`x-edge-${name}`]: 'origin-down' });
			res.end('bad gateway');
			return;
		}
		const { response, outcome, esi } = served;
		res.writeHead(response.status, {
			...Object.fromEntries(response.headers),
			[`x-edge-${name}`]: outcome === 'miss' || outcome === 'pass' ? 'miss' : 'hit',
			...(esi ? { [`x-edge-${name}-esi`]: 'assembled' } : {})
		});
		res.end(Buffer.from(await response.arrayBuffer()));
	});

	return new Promise((resolve) => {
		server.listen(port, '127.0.0.1', () => {
			resolve({
				name,
				port,
				base: `http://127.0.0.1:${port}`,
				state,
				close: () => new Promise<void>((r) => server.close(() => r()))
			});
		});
	});
}
