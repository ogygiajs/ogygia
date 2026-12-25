import { describe, expect, it } from 'vitest';
import * as D from '../src/defaults.ts';
import {
	boundKey,
	bound_to,
	edgeKey,
	parseKey,
	resourceKey,
	store_key,
	in_subtree,
	MAX_KEY_CHARS,
	NO_CACHE
} from '../src/edge/key.ts';
import { logRecord, parseLogRecord, type LogFields } from '../src/edge/record.ts';
import {
	walk,
	type EdgeNode,
	type EdgeNodeSource,
	type EdgeRequest,
	type NodeRead
} from '../src/edge/walk.ts';
import {
	member_hash,
	parseChain,
	parseEdgeCache,
	parseMember,
	readNodeAnswer,
	serializeChain,
	serializeEdgeCache,
	serializeMember
} from '../src/edge/wire.ts';
import { keyed_vary, node_answer, prove_key, read_edge_headers } from '../src/origin-edge.ts';
import { build8, fit_tags, resource_tag } from '../src/tags.ts';

describe('the named defaults', () => {
	it('every read of a Cloudflare page and its holes fits the request budget', () => {
		expect(
			(1 + D.CLOUDFLARE_MAX_INCLUDES) * (D.CLOUDFLARE_MAX_WALK + 2) + D.CLOUDFLARE_BUDGET_RESERVE
		).toBeLessThanOrEqual(D.CLOUDFLARE_REQUEST_BUDGET);
	});
	it('a publish attempt fits well inside the publish lease', () => {
		expect(D.PUBLISH_ATTEMPT_MS * 2).toBeLessThan(D.PUBLISH_LEASE_SEC * 1000);
	});
	it('each target keeps its record under its log field limit, CloudFront the smallest', () => {
		expect(D.LOG_RECORD_BYTES.cloudfront).toBeLessThanOrEqual(800);
		expect(D.LOG_RECORD_BYTES.cloudfront).toBeLessThan(D.LOG_RECORD_BYTES.cloudflare);
	});
	it('the edge never mints at CloudFront', () => {
		expect(D.CLOUDFRONT_MINTS).toBe(false);
	});
	it('a key is bounded at a length every CDN cache key takes', () => {
		expect(D.MAX_KEY_CHARS).toBe(1000);
	});
});

describe('the key grammar', () => {
	it('one path spelling is one key: %2f and %2F agree, %7E is ~, the trailing slash stays', () => {
		expect(store_key('/a%2fb')).toBe(store_key('/a%2Fb'));
		expect(store_key('/%7Ex')).toBe('/~x');
		expect(store_key('/fr/')).not.toBe(store_key('/fr'));
	});
	it('query order never splits a resource, and a query never merges with the bare path', () => {
		expect(resourceKey('/l', new URLSearchParams('b=1&a=2'))).toBe(
			resourceKey('/l', new URLSearchParams('a=2&b=1'))
		);
		expect(resourceKey('/l', new URLSearchParams('page=2'))).not.toBe(
			resourceKey('/l', new URLSearchParams())
		);
	});
	it('a key reads back as the walk it was made from, and a respelled key is refused', () => {
		const k = edgeKey('l', '/p?x=1', [['v;1', 'A&B']], ['abc']);
		expect(parseKey(k)).toEqual({
			kind: 'l',
			resource: '/p?x=1',
			walk: [['v;1', 'A&B']],
			hashes: ['abc']
		});
		expect(parseKey(k.replace('%3B', '%3b'))).toBeNull();
	});
	it('a key past 1000 characters is hashed with SHA-256, never cut', async () => {
		const long = edgeKey('l', '/p', [['v', 'x'.repeat(2000)]], ['a']);
		const bound = await boundKey(long);
		expect(bound).toMatch(/^l\.~[A-Za-z0-9_-]{22}$/);
		expect(await boundKey(long.replace(/x$/, 'y'))).not.toBe(bound);
	});
	it('a KVS key fits 512 bytes and keeps its head readable', async () => {
		const k = await bound_to(`h\0${'é'.repeat(400)}`, 500);
		expect(new TextEncoder().encode(k).length).toBeLessThanOrEqual(500);
	});
	it('a prefix holds its subtree and never a sibling that shares its letters', () => {
		expect(in_subtree('/fr/fr/x', '/fr/fr')).toBe(true);
		expect(in_subtree('/fr/fright', '/fr/fr')).toBe(false);
	});
});

const pure: EdgeNodeSource = {
	pure: { kind: 'split', h: 2 },
	key: { cookie: 'og-vid', mint: { days: 30, consent: { cookie: 'ok', value: 'yes' } } }
};

describe('the wire formats', () => {
	it('a member whose program is not base64 of UTF-8 JSON reads as no node', () => {
		const good = serializeMember('v', [pure]);
		expect(parseMember(good)).not.toBeNull();
		expect(parseMember(good.replace(/p=:[^:]*:/, 'p=:bm90IGpzb24=:'))).toBeNull();
		expect(parseMember(good.replace(/p=:[^:]*:/, 'p=:/w==:'))).toBeNull();
	});
	it('an og-vary member reads back with its sources, its mint rule and its hash', () => {
		const m = serializeMember('v', [pure, { cookie: 'c' }, { header: 'X-H' }]);
		const n = parseMember(m)!;
		expect(n.name).toBe('v');
		expect(n.sources).toEqual([pure, { cookie: 'c' }, { header: 'x-h' }]);
		expect(n.hash).toBe(member_hash('v', [pure, { cookie: 'c' }, { header: 'X-H' }]));
	});
	it('og-chain reads back node by node, then the leaf', () => {
		const c = parseChain(
			serializeChain([{ at: '%2Fp', name: 'v', sources: [{ cookie: 'c' }] }], '%2Fp&v;x1=A')
		)!;
		expect(c.nodes.map((n) => [n.key, n.node.name])).toEqual([['n.%2Fp', 'v']]);
		expect(c.leaf).toBe('n.%2Fp&v;x1=A');
	});
	it('og-edge-cache reads back, and no until means never', () => {
		const f = { ttl: 60, swr: 30, sie: 0, until: Infinity, read: 1_700_000_000_000 };
		expect(parseEdgeCache(serializeEdgeCache(f))).toEqual(f);
	});
	it('a node answer reads back as its node, the leaf, or unknown', () => {
		const a = node_answer({ name: 'v', sources: [{ cookie: 'c' }] });
		expect((readNodeAnswer(a.status, (h) => a.headers[h]) as EdgeNode).name).toBe('v');
		const l = node_answer('leaf');
		expect(readNodeAnswer(l.status, (h) => l.headers[h])).toBe('leaf');
		expect(readNodeAnswer(200, () => '1')).toBeNull();
	});
});

const request = (cookies: Record<string, string>): EdgeRequest => ({
	host: 'example.com',
	path: '/p',
	resource: '/p',
	cookie: (n) => cookies[n],
	header: () => undefined
});
const split = (_p: unknown, key: string) => (key.endsWith('b') ? 'B' : 'A');

describe('the walk', () => {
	const tree = (nodes: Record<number, NodeRead>) => ({
		now: 0,
		random: () => 'mintedmintedmintedmint',
		nodes: {
			get: async (k: string) =>
				nodes[(parseKey(k) as unknown as { walk: unknown[] }).walk.length] ?? null
		}
	});
	const v: EdgeNode = { name: 'v', sources: [{ cookie: 'who' }], hash: 'h1', bypass: ['session'] };
	it('ends at the leaf with each value from its node', async () => {
		const w = await walk(request({ who: 'b' }), tree({ 0: v, 1: 'leaf' }), {
			programs: {},
			maxWalk: 4
		});
		expect(w).toMatchObject({ walk: [['v', 'b']], complete: true, why: 'leaf' });
	});
	it('a cold node ends the walk incomplete', async () => {
		const w = await walk(request({}), tree({}), { programs: {}, maxWalk: 4 });
		expect(w).toMatchObject({ walk: [], complete: false, why: 'cold' });
	});
	it('a root bypass cookie bypasses the cache', async () => {
		const w = await walk(request({ session: '1' }), tree({ 0: v }), { programs: {}, maxWalk: 4 });
		expect(w.bypass).toBe(true);
	});
	it('mints an og-vid only with consent, and never logs one without it', async () => {
		const p: EdgeNode = { name: 'f', sources: [pure], hash: 'h', bypass: [] };
		const no = await walk(request({}), tree({ 0: p, 1: 'leaf' }), {
			programs: { split },
			maxWalk: 4
		});
		expect(no.vid).toBeNull();
		const yes = await walk(request({ ok: 'yes' }), tree({ 0: p, 1: 'leaf' }), {
			programs: { split },
			maxWalk: 4
		});
		expect(yes.vid).toMatchObject({ minted: true });
	});
	it('a sent og-vid is ignored once the consent the mint rule names no longer holds: its key is empty', async () => {
		const p: EdgeNode = { name: 'f', sources: [pure], hash: 'h', bypass: [] };
		const keys: string[] = [];
		const seen = (_p: unknown, key: string) => (keys.push(key), split(_p, key));
		const rows: Record<string, string>[] = [
			{ 'og-vid': 'kept-by-browser-b' },
			{ 'og-vid': 'kept-by-browser-b', ok: 'no' }
		];
		for (const cookies of rows) {
			const w = await walk(request(cookies), tree({ 0: p, 1: 'leaf' }), {
				programs: { split: seen },
				maxWalk: 4
			});
			expect(w.vid).toBeNull();
		}
		expect(keys).toEqual(['', '']);
		const yes = await walk(
			request({ 'og-vid': 'kept-by-browser-b', ok: 'yes' }),
			tree({ 0: p, 1: 'leaf' }),
			{ programs: { split: seen }, maxWalk: 4 }
		);
		expect(yes.vid).toMatchObject({ value: 'kept-by-browser-b', minted: false });
		expect(keys.at(-1)).toBe('kept-by-browser-b');
	});
	it('a program with no interpreter wired stops the walk: forward, private', async () => {
		const p: EdgeNode = { name: 'f', sources: [pure], hash: 'h', bypass: [] };
		const w = await walk(request({}), tree({ 0: p }), { programs: {}, maxWalk: 4 });
		expect(w.why).toBe('no_source');
	});
});

describe("origin's side of the edge", () => {
	const origin = {
		resource: '/p',
		walk: [
			['v', 'A'],
			['w', '']
		] as [string, string][],
		hashes: ['h1', 'h2']
	};
	it('proves only the exact leaf key of its own walk', async () => {
		expect(await prove_key(edgeKey('l', '/p', origin.walk, origin.hashes), origin)).toEqual({
			ok: true
		});
		expect(
			await prove_key(
				edgeKey(
					'l',
					'/p',
					[
						['v', 'B'],
						['w', '']
					],
					origin.hashes
				),
				origin
			)
		).toMatchObject({ why: 'value' });
		expect(await prove_key(edgeKey('l', '/p', origin.walk, ['h0', 'h2']), origin)).toMatchObject({
			why: 'hash'
		});
		expect(await prove_key(edgeKey('l', '/p', [['v', 'A']], ['h1']), origin)).toMatchObject({
			why: 'cover'
		});
		expect(await prove_key(edgeKey('n', '/p', origin.walk, origin.hashes), origin)).toMatchObject({
			why: 'kind'
		});
		expect(await prove_key(null, origin)).toMatchObject({ why: 'none' });
	});
	it('refuses every key but its own walk’s leaf, naming why', async () => {
		const refused = (why: string) => ({ ok: false, why });
		expect(await prove_key(NO_CACHE, origin)).toEqual(refused('bypass'));
		expect(await prove_key('not a key', origin)).toEqual(refused('unreadable'));
		expect(await prove_key(edgeKey('n', '/p', origin.walk, origin.hashes), origin)).toEqual(
			refused('kind')
		);
		const long = '/p'.padEnd(MAX_KEY_CHARS + 10, 'x');
		expect(await prove_key(await boundKey(edgeKey('l', long, [], [])), origin)).toEqual(
			refused('hashed')
		);
		expect(await prove_key(edgeKey('l', '/q', origin.walk, origin.hashes), origin)).toEqual(
			refused('resource')
		);
		expect(
			await prove_key(
				edgeKey('l', '/p', [...origin.walk, ['x', '1']], [...origin.hashes, 'h3']),
				origin
			)
		).toEqual(refused('deeper'));
	});
	it('reads og-key and og-rid only on a proved connection', () => {
		const h = (n: string) => ({ 'og-key': 'l.%2Fp', 'og-rid': 'r' })[n];
		expect(read_edge_headers(h, false)).toEqual({ key: null, rid: null, strip: [] });
		expect(read_edge_headers(h, true)).toMatchObject({ key: 'l.%2Fp', rid: 'r' });
	});
	it('a proved public answer varies on og-key', () => {
		expect(keyed_vary('Accept-Encoding')).toBe('Accept-Encoding, og-key');
		expect(keyed_vary('og-key')).toBe('og-key');
	});
});

describe('the log record', () => {
	const f: LogFields = {
		rid: 'abc',
		kind: 'page',
		depth: 2,
		vid: 'vid12345',
		purpose: 'prefetch',
		a: 'x'.repeat(600),
		key: 'l.%2Fp',
		error: null
	};
	it('fits each target, dropping key, then purpose, then og-a (marked truncated)', () => {
		for (const max of Object.values(D.LOG_RECORD_BYTES))
			expect(logRecord(f, max).length).toBeLessThanOrEqual(max);
		const cut = parseLogRecord(logRecord(f, 400))!;
		expect(cut.rid).toBe('abc');
		expect(cut.truncated).toBe(true);
	});
	it('reads back what it wrote', () => {
		const r = parseLogRecord(logRecord({ ...f, a: 'a1' }, 2000))!;
		expect(r).toMatchObject({ rid: 'abc', depth: 2, vid: 'vid12345', a: 'a1', key: 'l.%2Fp' });
	});
});

describe('tags', () => {
	it('build8 differs for adversarial version names that share a prefix', () => {
		const names = [
			'release-2026-12-21a',
			'release-2026-12-21b',
			'release-2026-12-21',
			'release-2026-12-2'
		];
		expect(new Set(names.map(build8)).size).toBe(names.length);
	});
	it('a resource tag names one host and path', () => {
		expect(resource_tag('a.com', '/p')).not.toBe(resource_tag('b.com', '/p'));
	});
	it('required tags always stay; optional ones are cut to the budget, in order', () => {
		const { kept, cut } = fit_tags([resource_tag('a', '/p'), 'og.b.x', 'og.s.1', 'og.s.2'], {
			max: 3,
			header: 1000,
			tag: 128
		});
		expect(kept).toEqual([resource_tag('a', '/p'), 'og.b.x', 'og.s.1']);
		expect(cut).toEqual(['og.s.2']);
	});
});
