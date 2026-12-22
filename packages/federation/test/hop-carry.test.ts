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
import { serve_federation } from '../src/serve.ts';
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

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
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
		const res = await serve_federation(peer_event(claims));
		const doc = (await res!.json()) as { reads: Record<string, string | null> };
		expect(seen_visitor).toEqual(claims);
		expect(recomputed).toBe('bold');
		expect(doc.reads).toEqual({ 't:hero': 'bold', 'visitor:': null });
	});

	it('the unsigned catalog lists the varies the peer reads', async () => {
		federate({ name: 'cms', vary: ['t:nav', { vary: 't:hero' }], open: true, widgets: {} });
		const url = new URL('http://mfe.test/og/fragment/__catalog');
		const res = await serve_federation({ url, request: new Request(url) } as RequestEvent);
		expect(await res!.json()).toEqual({ names: [], widgets: {}, vary: ['t:hero', 't:nav'] });
	});
});
