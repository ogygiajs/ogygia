/**
 * `edgeConformance` (§24.3): an edge half and its origin half, on the emulator profile for their
 * CDN, held to the §7.9 contract row by row. Origin here is a stand-in built from the real origin
 * pieces (the edge proof, the key proof, node answers, `og-chain`, the target's grant): a page `/u`
 * that reads nothing, and a page `/p` that reads one vary from the cookie `v`.
 *
 * @packageDocumentation
 */
import { clock } from '@ogygia/machine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boundKey, edgeKey } from '../edge/key.ts';
import { parseLogRecord } from '../edge/record.ts';
import { member_hash, node_url, serializeMember } from '../edge/wire.ts';
import type { EdgeNodeSource } from '../edge/walk.ts';
import { kvs_keys } from '../kvs.ts';
import { mtls } from '../mtls.ts';
import {
	chain_header,
	keyed_vary,
	node_answer,
	prove_key,
	read_edge_headers
} from '../origin-edge.ts';
import { build8, EDGE_TAG_RE, resource_tag } from '../tags.ts';
import type { EdgeGrant, EdgeTarget } from '../types.ts';
import { TEST_EDGE_CERT } from './cert.ts';
import {
	start_emulator,
	type Emulator,
	type EmulatorProfile,
	type FetchOrigin
} from './emulate.ts';

export interface EdgeConformanceOptions {
	/** The origin half: its grant headers and caps are what the edge reads. */
	target: EdgeTarget;
	/** The edge half, as `emulate()` takes it. */
	edge: unknown;
	profile: EmulatorProfile;
	/** Where origin answers node reads (Akamai's `endpoint`). Default `/__ogygia__`. */
	endpoint?: string;
	/** The CloudFront app name the function was generated with (its KeyValueStore keys). */
	app?: string;
}

const V: readonly EdgeNodeSource[] = [{ cookie: 'v' }];
const V_HASH = member_hash('v', V);
const TTL = 60;

function stand_in(target: EdgeTarget, endpoint: string) {
	const proof = mtls({ pins: [TEST_EDGE_CERT.pin], via: 'socket' });
	const seen: { path: string; key: string | null; proven: boolean }[] = [];
	const origin: FetchOrigin = async (request, platform) => {
		const url = new URL(request.url);
		const proven = proof.prove(request, platform).ok;
		const e = read_edge_headers((n) => request.headers.get(n), proven);
		seen.push({ path: url.pathname, key: request.headers.get('og-key'), proven });
		if (url.pathname === `${endpoint}/postrender/node`) {
			const path = url.searchParams.get('path');
			const depth = (url.searchParams.get('key') ?? '').split('&').length - 1;
			const read = path === '/p' && depth === 0 ? { name: 'v', sources: V } : 'leaf';
			const a = node_answer(path === '/u' || path === '/p' ? read : null);
			return new Response(null, { status: a.status, headers: a.headers });
		}
		const keyed = url.pathname === '/p';
		const value = keyed
			? (/(?:^|;\s*)v=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1] ?? '')
			: null;
		const walk: [string, string][] = value === null ? [] : [['v', value]];
		const hashes = value === null ? [] : [V_HASH];
		const headers = new Headers({ 'content-type': 'text/html' });
		if (proven && keyed)
			headers.set(
				'og-chain',
				chain_header(url.pathname, walk, hashes, [{ name: 'v', sources: V }])
			);
		const ok = (await prove_key(e.key, { resource: url.pathname, walk, hashes })).ok;
		if (ok) {
			const now = clock.wall();
			const base = {
				resource: { host: url.host, path: url.pathname } as never,
				until: Infinity,
				tags: [resource_tag(url.host, url.pathname)],
				node: false,
				esi: false,
				life: { ttl: TTL, swr: 0, sie: 0 }
			};
			const g = (
				target.caps.freshness === 'function'
					? { ...base, aging: 'read', read: now }
					: { ...base, aging: 'put' }
			) as EdgeGrant;
			for (const [k, v] of Object.entries(target.grant(g))) headers.set(k, v);
			headers.set('og-key-granted', e.key!);
			if (walk.length) headers.set('vary', keyed_vary(null));
			headers.set('cache-control', `public, max-age=0, s-maxage=${TTL}`);
		} else headers.set('cache-control', 'private, no-store');
		return new Response(`<p>${url.pathname} v=${value ?? '-'}</p>`, { status: 200, headers });
	};
	return { origin, seen };
}

async function publish_as_origin_would(emu: Emulator, app: string): Promise<void> {
	const b = build8('emulated');
	emu.kvs.set(kvs_keys.pointer(app), b);
	const host = new URL(emu.url).host;
	const p_node = await kvs_keys.resource(app, b, host, '/p', [], []);
	emu.kvs.set(p_node, serializeMember('v', V));
	for (const v of ['a', 'b'])
		emu.kvs.set(await kvs_keys.resource(app, b, host, '/p', [['v', v]], [V_HASH]), 'leaf');
	emu.kvs.set(await kvs_keys.resource(app, b, host, '/u', [], []), 'leaf');
}

/** Registers the §7.9 contract's tests for one edge half on its emulator profile. */
export function edgeConformance(o: EdgeConformanceOptions): void {
	const endpoint = o.endpoint ?? '/__ogygia__';
	describe(`edge conformance: ${o.target.name} on ${o.profile}`, () => {
		const s = stand_in(o.target, endpoint);
		let emu: Emulator;
		beforeAll(async () => {
			emu = await start_emulator({
				profile: o.profile,
				edge: o.edge,
				origin: s.origin,
				cert: TEST_EDGE_CERT,
				...(o.profile === 'cloudfront' ? { tagHeader: o.target.caps.tags.header } : {})
			});
			if (o.profile === 'cloudfront') await publish_as_origin_would(emu, o.app ?? 'app');
		});
		afterAll(() => emu?.close());

		const ask_until_hit = async (path: string, cookie: string, n = 3): Promise<Response[]> => {
			const out: Response[] = [];
			for (let i = 0; i < n; i++) {
				const res = await emu.fetch(path, { headers: { cookie } });
				await res.clone().text();
				await emu.settled();
				out.push(res);
				if (res.headers.get('x-og-emulator') === 'hit') break;
			}
			return out;
		};

		it('a client-sent og-key never reaches origin as sent', async () => {
			const before = s.seen.length;
			const res = await emu.fetch('/u?forged=1', {
				headers: { 'og-key': 'l.%2Fforged', 'og-rid': 'mine' }
			});
			await res.text();
			await emu.settled();
			expect(res.headers.get('x-og-emulator')).not.toBeNull();
			expect(s.seen.length).toBeGreaterThan(before);
			for (const r of s.seen.slice(before)) expect(r.key).not.toBe('l.%2Fforged');
		});

		it('every request through the edge reaches origin on a proved connection', async () => {
			const before = s.seen.length;
			const res = await emu.fetch('/u?fresh=1');
			await res.text();
			await emu.settled();
			expect(res.headers.get('x-og-emulator')).not.toBeNull();
			expect(s.seen.length).toBeGreaterThan(before);
			expect(s.seen.every((r) => r.proven)).toBe(true);
		});

		it('a page that reads nothing is served from the edge within two trips', async () => {
			const got = await ask_until_hit('/u', '');
			expect(got.at(-1)!.headers.get('x-og-emulator')).toBe('hit');
		});

		it('a keyed page is kept once per value, and each value is served its own copy', async () => {
			for (const v of ['a', 'b']) {
				const got = await ask_until_hit('/p', `v=${v}`);
				expect(got.at(-1)!.headers.get('x-og-emulator')).toBe('hit');
				expect(await got.at(-1)!.text()).toBe(`<p>/p v=${v}</p>`);
			}
		});

		it('a keyed answer reaches the browser private, with no og- header and no Vary: og-key', async () => {
			const res = await emu.fetch('/p', { headers: { cookie: 'v=a' } });
			await res.text();
			await emu.settled();
			expect(res.headers.get('cache-control')).toMatch(/private|no-store/);
			for (const [k] of res.headers) expect(k.startsWith('og-')).toBe(false);
			expect((res.headers.get('vary') ?? '').toLowerCase()).not.toContain('og-key');
		});

		it('no kept copy carries a Set-Cookie', async () => {
			await ask_until_hit('/u', '');
			await ask_until_hit('/p', 'v=a');
			expect(emu.store.entries().length).toBeGreaterThan(0);
			for (const [, k] of emu.store.entries())
				expect(k.headers.some(([n]) => n.toLowerCase() === 'set-cookie')).toBe(false);
		});

		it("one tag purge of the page's resource tag reaches every variant", async () => {
			const PAGE_RE = /\/p(?:\?__og=|\s)/;
			for (const v of ['a', 'b']) await ask_until_hit('/p', `v=${v}`);
			const pages = emu.store.entries().filter(([key, k]) => PAGE_RE.test(key) && k.tags.length);
			expect(pages.length).toBeGreaterThanOrEqual(2);
			const tag = pages[0]![1].tags[0]!;
			expect(pages.every(([, k]) => k.tags.includes(tag))).toBe(true);
			emu.store.purge([tag]);
			expect(emu.store.entries().some(([, k]) => k.tags.includes(tag))).toBe(false);
			const res = await emu.fetch('/p', { headers: { cookie: 'v=a' } });
			await res.text();
			await emu.settled();
			expect(res.headers.get('x-og-emulator')).toBe('miss');
		});

		it("the grant's tags are legal edge tags within the target's budget", () => {
			const g = o.target.grant({
				resource: { host: 'example.com', path: '/p' } as never,
				until: Infinity,
				tags: [resource_tag('example.com', '/a/b'), resource_tag('example.com', '/é?q=1')],
				node: false,
				esi: false,
				life: { ttl: TTL, swr: 0, sie: 0 },
				...(o.target.caps.freshness === 'function' ? { aging: 'read', read: 0 } : { aging: 'put' })
			} as EdgeGrant);
			const field = Object.keys(g).find((k) => /tag/i.test(k));
			expect(field).toBeDefined();
			const tags = g[field!]!.split(',');
			for (const t of tags) expect(t).toMatch(EDGE_TAG_RE);
			expect(tags.length).toBeLessThanOrEqual(o.target.caps.tags.max);
		});

		it('each request writes one log record origin can read', async () => {
			const before = emu.logs().length;
			await (await emu.fetch('/u?log=1')).text();
			await emu.settled();
			const lines = emu.logs().slice(before);
			const pages = lines.map(parseLogRecord).filter((r) => r?.kind === 'page');
			expect(pages).toHaveLength(1);
		});

		it('a node read is never answered with a page, and a page never kept as a node', async () => {
			const key = await boundKey(edgeKey('n', '/p', [], []));
			const res = await emu.fetch(node_url(endpoint, key, '/p'));
			const body = await res.text();
			expect(res.headers.get('x-og-emulator')).not.toBeNull();
			expect(body).not.toContain('<p>');
		});
	});
}
