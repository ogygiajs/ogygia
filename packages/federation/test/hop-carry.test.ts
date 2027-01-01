// A hop is a carrier (flags spec §14): the shell signs the visitor, core's browser id and the values
// of the varies it carries to the peer; the peer's owners recompute them from the hop; the
// fragment's reads come back and are noted into the shell's read set; the peer-doc cache keeps a
// fragment once per value vector of what it read. The vary owner is a stand-in (`t:`), keyed on the
// `t` header at the shell and on the hop's `vary` under a forward: the router and federation import
// nothing from flags.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { handle, visitor } from '@ogygia/core/server';
import { ownerHandle, type VaryOwner } from '@ogygia/core/plugin';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { routes } from '@ogygia/router';
import { PeerHandle } from '../src/peer.ts';
import { federate } from '../src/federate.ts';
import { mount } from '../src/mount.ts';
import { install_federation, serve_federation } from '../src/serve.ts';
import { fed_app } from '../src/app.ts';
// (core internals a test drives: the running code's request)
import { set_current_request } from '../../core/src/plugin/facts.ts';
import { set_federation } from '../src/registry.ts';
import fed_server from '../src/server.ts';
import { sign_headers, verify_signed_request, type Claims } from '../src/wire.ts';

const fed = startPlugin(fed_server, { name: '@ogygia/federation' });
const app = fed.app;

/** A stand-in vary owner: `t:<name>` is the `t` header's value at the shell; under a hop, the
 *  value the hop carried. It crosses a hop. */
const owner: VaryOwner = {
	prefix: 't:',
	recompute(request, name) {
		const v = app.visitor(request);
		if (v?.vary !== undefined) return (v.vary as Record<string, string>)[name];
		return request.headers.get('t') ?? '';
	},
	carrier: () => ({ hop: true })
};
handle({
	visitor: (e) => ({ sub: e.request.headers.get('user') ?? 'u1' }),
	vary: { owners: [ownerHandle(owner)] }
});

const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-65');
const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const priv = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');

const doc_json = (extra: Record<string, unknown> = {}) =>
	JSON.stringify({ status: 200, title: 't', css: [], body: 'B', ...extra });

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	set_federation(null);
});

/** The claims the last signed hop carried. */
function claims_of(seen: Request): Claims | undefined {
	return verify_signed_request({ publicKeys: [pub], audience: 'mfe.test' }, seen, new URL(seen.url))
		?.user;
}

function capture(reads: Record<string, string | null> = {}) {
	const seen: Request[] = [];
	vi.stubGlobal('fetch', async (u: URL, init?: RequestInit) => {
		seen.push(new Request(u, init));
		return new Response(doc_json({ reads, body: `B${seen.length}` }));
	});
	return seen;
}

describe('the hop’s claims', () => {
	it('carry the visitor, the browser id and each declared vary the shell recomputes', async () => {
		const seen = capture();
		const cms = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', vary: ['t:hero', { vary: 't:nav' }] },
			'shell',
			priv
		);
		const request = new Request('http://shell.test/x', {
			headers: { t: 'bold', cookie: 'og-vid=abcdefgh12345678' }
		});
		await cms.doc(request, '/p', '');
		expect(claims_of(seen[0])).toEqual({
			sub: 'u1',
			vid: 'abcdefgh12345678',
			vary: { 't:hero': 'bold', 't:nav': 'bold' }
		});
	});

	it('depend only on the declared varies and the visitor, not on what the shell read before', async () => {
		const seen = capture();
		const cms = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', vary: ['t:hero'] },
			'shell',
			priv
		);
		const headers = { t: 'bold', cookie: 'og-vid=abcdefgh12345678' };
		const plain = new Request('http://shell.test/x', { headers });
		const read_first = new Request('http://shell.test/x', { headers });
		app.vary(read_first, 't:other', 'bold');
		app.vary(read_first, 't:third', 'x');
		await cms.doc(plain, '/p', '');
		await cms.doc(read_first, '/p', '');
		// (each hop verifies once: a second check of one hop is a replay)
		const [first, second] = [claims_of(seen[0]), claims_of(seen[1])];
		expect(second).toEqual(first);
		expect(Object.keys(second!.vary as object)).toEqual(['t:hero']);
	});

	it('take the visitor from the running request, read before the first await', async () => {
		const seen = capture();
		const cms = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', vary: ['t:hero'] },
			'shell',
			priv
		);
		const request = new Request('http://shell.test/x', { headers: { t: 'bold', user: 'u7' } });
		// the running request is found only while the read runs synchronously, as Kit without
		// AsyncLocalStorage finds it
		const until_first_await = <T>(read: () => Promise<T>): Promise<T> => {
			let running: Request | undefined = request;
			set_current_request(() => running);
			try {
				return read();
			} finally {
				running = undefined;
				set_current_request(null);
			}
		};
		await until_first_await(() => cms.doc(undefined, '/p', ''));
		await until_first_await(() =>
			cms.postDoc(undefined, '/p', '', new ArrayBuffer(0), 'text/plain')
		);
		await until_first_await(() => cms.widgetDoc(undefined, 'w')).catch(() => {});
		expect(seen.map((s) => claims_of(s)?.sub)).toEqual(['u7', 'u7', 'u7']);
	});

	it('are built without noting anything in the shell’s read set', async () => {
		capture();
		const cms = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', vary: ['t:hero'] },
			'shell',
			priv
		);
		const request = new Request('http://shell.test/x', { headers: { t: 'bold' } });
		await cms.doc(request, '/p', '');
		expect([...app.reads(request).varies.keys()]).toEqual([]);
	});
});

describe('a hole’s hop', () => {
	it('carries the claims the shell builds for the browser’s request, never an identity the browser sent', async () => {
		install_federation(fed_app()!);
		const minting = new Request('http://shell.test/x');
		set_current_request(() => minting);
		const { cms } = federate({
			name: 'shell',
			key: priv,
			peers: { cms: { origin: 'http://mfe.test', vary: ['t:hero'] } }
		});
		const hole = await cms.page('/p', { render: 'deferred' });
		set_current_request(null);
		const seen = capture();
		const u = new URL((hole as { url: string }).url, 'http://shell.test');
		const browser = new Request(u, {
			headers: { t: 'bold', user: 'u9', 'x-og-user': JSON.stringify({ sub: 'admin' }) }
		});
		await serve_federation({
			url: u,
			request: browser,
			cookies: { get: () => undefined },
			locals: {}
		} as unknown as RequestEvent);
		expect(claims_of(seen[0])).toMatchObject({ sub: 'u9', vary: { 't:hero': 'bold' } });
	});
});

describe('the fragment’s reads come back', () => {
	it('a mounted fragment that read only carried varies leaves the shell page keyed, and is kept once per value', async () => {
		const seen = capture({ 't:hero': 'bold' });
		const cms = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', vary: ['t:hero'], cache: { ttl: 60_000 } },
			'shell',
			priv
		);
		const table = routes({ '/cms/[...rest]': mount(cms) });
		const first = new Request('http://shell.test/cms/a', { headers: { t: 'bold' } });
		const second = new Request('http://shell.test/cms/a', { headers: { t: 'bold' } });
		await (await table.fetch(first))!.text();
		await (await table.fetch(second))!.text();
		expect(seen).toHaveLength(1); // the second visitor with the same value is served the kept one
		for (const r of [first, second]) {
			expect(app.reads(r).perVisitor).toBeNull();
			expect(app.reads(r).varies.get('t:hero')).toBe('bold');
		}
		const other = new Request('http://shell.test/cms/a', { headers: { t: 'plain' } });
		await (await table.fetch(other))!.text();
		expect(seen).toHaveLength(2); // another value is another copy
	});

	it('a fragment that read a vary the shell did not carry is per visitor, never kept, and said in dev', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const seen = capture({ 't:undeclared': 'x' });
		const cms = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', vary: ['t:hero'], cache: { ttl: 60_000 } },
			'shell',
			priv
		);
		const a = new Request('http://shell.test/x', { headers: { t: 'bold' } });
		const b = new Request('http://shell.test/x', { headers: { t: 'bold' } });
		await cms.doc(a, '/p', '');
		await cms.doc(b, '/p', '');
		expect(seen).toHaveLength(2);
		expect(app.reads(a).perVisitor).toBe('t:undeclared');
		expect(said.mock.calls.flat().join(' ')).toContain('federation_read_undeclared');
	});

	it('a fragment that read a core owner’s vary (a cookie, a header, the visitor, the browser id) is per visitor, and no warning names it', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const seen = capture({
			'cookie:sid': 'x',
			'header:accept': 'y',
			'visitor:': null,
			'browser:': null
		});
		const cms = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', vary: ['t:hero'], cache: { ttl: 60_000 } },
			'shell',
			priv
		);
		const a = new Request('http://shell.test/x', { headers: { t: 'bold' } });
		const b = new Request('http://shell.test/x', { headers: { t: 'bold' } });
		await cms.doc(a, '/p', '');
		await cms.doc(b, '/p', '');
		expect(seen).toHaveLength(2);
		expect(app.reads(a).perVisitor).not.toBeNull();
		expect(said.mock.calls.flat().join(' ')).not.toContain('federation_read_undeclared');
	});

	it('outside any request, a fragment that read no vary is kept, and one that read a vary never is', async () => {
		const seen = capture();
		const cms = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', vary: ['t:hero'], cache: { ttl: 60_000 } },
			'shell',
			priv
		);
		await cms.doc(undefined, '/plain', '');
		await cms.doc(undefined, '/plain', '');
		expect(seen).toHaveLength(1);
		const keyed = capture({ 't:hero': 'bold' });
		await cms.doc(undefined, '/keyed', '');
		await cms.doc(undefined, '/keyed', '');
		expect(keyed).toHaveLength(2);
	});

	it('reads that waited on one fetch of a fragment that read per visitor each fetch their own', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const seen = capture({ 't:undeclared': 'x' });
		const cms = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', vary: ['t:hero'], cache: { ttl: 60_000 } },
			'shell',
			priv
		);
		const a = new Request('http://shell.test/x', { headers: { t: 'bold' } });
		const b = new Request('http://shell.test/x', { headers: { t: 'bold' } });
		const docs = await Promise.all([cms.doc(a, '/p', ''), cms.doc(b, '/p', '')]);
		expect(seen).toHaveLength(2);
		expect(new Set(docs.map((d) => d.body)).size).toBe(2);
	});

	it('a value the peer read that differs from the one carried is per visitor', async () => {
		capture({ 't:hero': 'plain' });
		const cms = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', vary: ['t:hero'] },
			'shell',
			priv
		);
		const request = new Request('http://shell.test/x', { headers: { t: 'bold' } });
		await cms.doc(request, '/p', '');
		expect(app.reads(request).perVisitor).toBe('t:hero');
	});
});

describe('the peer under a hop', () => {
	function peer_event(claims: Claims): RequestEvent {
		const url = new URL('http://mfe.test/og/fragment/page?path=/p');
		const headers = sign_headers(priv, 'GET', url, undefined, claims, 'mfe.test');
		const request = new Request(url, { headers });
		return {
			url,
			request,
			params: {},
			route: { id: null },
			cookies: { get: () => undefined },
			locals: {},
			setHeaders() {},
			isDataRequest: false,
			isSubRequest: false
		} as unknown as RequestEvent;
	}

	it('a peer route under a hop reads the shell’s carried varies, and its document reports them', async () => {
		let seen_visitor: unknown;
		let recomputed: string | undefined;
		const table = routes({
			'/p': {
				GET: async (c) => {
					seen_visitor = visitor(c);
					recomputed = owner.recompute!(c.request, 't:hero') as string | undefined;
					app.vary(c.request, 't:hero', recomputed);
					return c.text('<html><head></head><body>P</body></html>', {
						headers: { 'content-type': 'text/html' }
					});
				}
			}
		});
		federate({
			name: 'cms',
			expose: table,
			audience: 'mfe.test',
			vary: ['t:hero'],
			peers: { shell: { origin: 'http://shell.test', key: pub } }
		});
		const claims = { sub: 'u7', vid: 'abcdefgh12345678', vary: { 't:hero': 'bold' } };
		const event = peer_event(claims);
		const res = await serve_federation(event);
		const doc = (await res!.json()) as { reads: Record<string, string | null> };
		expect(seen_visitor).toEqual(claims);
		expect(recomputed).toBe('bold');
		expect(doc.reads).toEqual({ 't:hero': 'bold', 'visitor:': null });
		// and the answer itself is keyed on what its render read, as a page would be
		expect(Object.fromEntries(app.reads(event.request).varies)).toEqual(doc.reads);
	});

	it('the unsigned catalog lists the varies the peer reads', async () => {
		federate({ name: 'cms', vary: ['t:nav', { vary: 't:hero' }], open: true, widgets: {} });
		const url = new URL('http://mfe.test/og/fragment/__catalog');
		const res = await serve_federation({ url, request: new Request(url) } as RequestEvent);
		expect(await res!.json()).toEqual({ names: [], widgets: {}, vary: ['t:hero', 't:nav'] });
	});
});
