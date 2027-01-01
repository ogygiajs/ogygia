// A signed request to a peer carries the visitor's claims and a one-use signature. A peer (or an edge
// in front of it) that answers with a transport redirect must not get those headers sent on to the
// redirect's target, which could replay the unspent signature to the real peer: the document
// protocol carries a page's redirect in its document (`location`), so a 3xx on the wire is a failed
// hop, never followed (#2367).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateKeyPairSync } from 'node:crypto';
import { isHttpError } from '@ogygia/router';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { PeerHandle, hop_failure_status } from '../src/peer.ts';
import { broadcast_thaw, federate } from '../src/federate.ts';
import { current_federation, set_federation } from '../src/registry.ts';
import { THAW_PATH } from '../src/wire.ts';
import fed_server from '../src/server.ts';

startPlugin(fed_server, { name: '@ogygia/federation' });

const { privateKey } = generateKeyPairSync('ed25519');
const key = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');

type Asked = { method: string; url: string; signed: boolean };

/** A server that records what it was asked, answering with `answer` (given all it was asked). */
function stub(
	answer: (
		req: IncomingMessage,
		asked: readonly Asked[]
	) => { status: number; headers?: Record<string, string> }
) {
	const asked: Asked[] = [];
	const server: Server = createServer((req, res) => {
		asked.push({
			method: req.method ?? '',
			url: req.url ?? '',
			signed: 'x-og-cap' in req.headers || 'x-og-sig' in req.headers
		});
		req.resume();
		req.on('end', () => {
			const a = answer(req, asked);
			res.writeHead(a.status, a.headers);
			res.end(JSON.stringify({ status: 200, title: 't', css: [], body: 'elsewhere', html: 'w' }));
		});
	});
	return {
		asked,
		server,
		get origin() {
			const { port } = server.address() as AddressInfo;
			return `http://127.0.0.1:${port}`;
		}
	};
}

/** Where the peer's redirect points: another origin, which must never be asked. */
const elsewhere = stub(() => ({ status: 200, headers: { 'content-type': 'application/json' } }));
/** The redirect status the peer answers with. */
let redirect_status = 302;
/** The peer: every request is answered with a redirect to `elsewhere`, but a thaw notice's second
 *  try, which it takes. */
const peer = stub((req, asked): { status: number; headers: Record<string, string> } =>
	req.url === THAW_PATH && asked.filter((a) => a.url === THAW_PATH).length > 1
		? { status: 200, headers: { 'content-type': 'application/json' } }
		: {
				status: redirect_status,
				headers: { location: `http://localhost:${new URL(elsewhere.origin).port}${req.url ?? '/'}` }
			}
);

beforeAll(async () => {
	for (const s of [elsewhere, peer])
		await new Promise<void>((r) => s.server.listen(0, '127.0.0.1', () => r()));
});
afterAll(async () => {
	for (const s of [elsewhere, peer]) await new Promise((r) => s.server.close(r));
});

let warned: string[] = [];
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	set_federation(null);
	redirect_status = 302;
	peer.asked.length = 0;
	elsewhere.asked.length = 0;
});
function listen() {
	warned = [];
	vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => void warned.push(a.join(' ')));
}

const handle = () => new PeerHandle('cms', { origin: peer.origin }, 'shell', key);
const said_redirect = () =>
	warned.some((w) => w.includes('federation_peer_answer_invalid') && w.includes('a 302 redirect'));

describe('a signed request a peer answers with a redirect to another origin', () => {
	it('a page read: the redirect is not followed, the read is a 502, and it is said', async () => {
		listen();
		const e = await handle()
			.doc(undefined, '/p', '')
			.catch((err: unknown) => err);
		expect(peer.asked).toMatchObject([{ method: 'GET', signed: true }]);
		expect(elsewhere.asked).toEqual([]);
		expect(isHttpError(e) && e.status).toBe(502);
		expect(said_redirect()).toBe(true);
	});

	it('a post: the redirect is not followed, the post is a 502, and it is said', async () => {
		listen();
		const body = new TextEncoder().encode('a=1').buffer as ArrayBuffer;
		const e = await handle()
			.postDoc(undefined, '/p', '', body, 'application/x-www-form-urlencoded')
			.catch((err: unknown) => err);
		expect(peer.asked).toMatchObject([{ method: 'POST', signed: true }]);
		expect(elsewhere.asked).toEqual([]);
		expect(isHttpError(e) && e.status).toBe(502);
		expect(said_redirect()).toBe(true);
	});

	it('a widget read: the redirect is not followed, the hop is a 502, and it is said', async () => {
		listen();
		const e = await handle()
			.widgetDoc(undefined, 'kpis')
			.catch((err: unknown) => err);
		expect(peer.asked).toMatchObject([{ method: 'GET', signed: true }]);
		expect(elsewhere.asked).toEqual([]);
		expect(hop_failure_status(e)).toBe(502);
		expect(said_redirect()).toBe(true);
	});

	it('a thaw notice: the redirect is not followed, and the notice is sent to the peer again until it takes it', async () => {
		listen();
		federate({ name: 'shell', key, peers: { cms: { origin: peer.origin } } });
		const missed = await broadcast_thaw(current_federation()!, {
			id: 'n1',
			hop: 0,
			tags: ['p:/x']
		});
		expect(missed).toEqual(new Set());
		expect(peer.asked).toMatchObject([
			{ method: 'POST', url: THAW_PATH, signed: true },
			{ method: 'POST', url: THAW_PATH, signed: true }
		]);
		expect(elsewhere.asked).toEqual([]);
	});

	for (const status of [307, 308])
		it(`a post the peer answers with a ${status} (which keeps the method and body): nothing is sent on`, async () => {
			listen();
			redirect_status = status;
			const body = new TextEncoder().encode('a=1').buffer as ArrayBuffer;
			const e = await handle()
				.postDoc(undefined, '/p', '', body, 'application/x-www-form-urlencoded')
				.catch((err: unknown) => err);
			expect(peer.asked).toMatchObject([{ method: 'POST', signed: true }]);
			expect(elsewhere.asked).toEqual([]);
			expect(isHttpError(e) && e.status).toBe(502);
			expect(warned.some((w) => w.includes(`a ${status} redirect`))).toBe(true);
		});
});

describe('an opaque redirect (status 0, as a browser fetch gives one in manual mode)', () => {
	it('is a failed hop, said as a redirect', async () => {
		listen();
		vi.stubGlobal('fetch', async () => {
			const res = new Response(null, { status: 200 });
			Object.defineProperty(res, 'type', { value: 'opaqueredirect' });
			Object.defineProperty(res, 'status', { value: 0 });
			Object.defineProperty(res, 'ok', { value: false });
			return res;
		});
		const e = await handle()
			.doc(undefined, '/p', '')
			.catch((err: unknown) => err);
		expect(isHttpError(e) && e.status).toBe(502);
		expect(
			warned.some((w) => w.includes('federation_peer_answer_invalid') && w.includes('a redirect'))
		).toBe(true);
	});
});
