// The fake CDN's own behavior: what each profile keeps, for whom and for how long. What ogygia's
// answers do behind it is packages/core/test/cdn-matrix.test.ts.
import { describe, expect, it } from 'vitest';
import {
	FakeCdn,
	PROFILES,
	chain,
	type CdnOptions,
	type Profile,
	type ProfileName
} from '../src/cdn/index.ts';

type Headers_ = Record<string, string>;

/** A cache on a clock the test moves, in front of an origin that numbers its answers. */
function rig(profile: Profile | ProfileName = 'rfc', options: Partial<CdnOptions> = {}) {
	let now = 0;
	const cdn = new FakeCdn(profile, { now: () => now, ...options });
	const asked: Request[] = [];
	const origin = {
		headers: { 'cache-control': 'public, max-age=10' } as Headers_,
		status: 200,
		down: false,
		/** held until `open()`, to make requests overlap */
		gate: null as Promise<void> | null,
		answer: async (request: Request): Promise<Response> => {
			asked.push(request);
			const n = asked.length;
			const { headers, status } = origin;
			if (origin.gate) await origin.gate;
			if (origin.down) throw new Error('origin down');
			if (headers.etag && request.headers.get('if-none-match') === headers.etag)
				return new Response(null, { status: 304, headers });
			return new Response(status === 204 ? null : `answer ${n}`, { status, headers });
		}
	};
	const get = async (path = '/a', headers: Headers_ = {}) => {
		const served = await cdn.serve(
			new Request(`https://app.test${path}`, { headers }),
			origin.answer
		);
		return {
			outcome: served.outcome,
			status: served.response.status,
			body: await served.response.text(),
			headers: served.response.headers
		};
	};
	return {
		cdn,
		origin,
		asked,
		get,
		wait: (seconds: number) => (now += seconds * 1000),
		/** asks twice: was the second answered from the store? */
		kept: async (path = '/a', first: Headers_ = {}, second: Headers_ = first) => {
			await get(path, first);
			return (await get(path, second)).outcome === 'hit';
		}
	};
}

describe('what a shared cache keeps', () => {
	it.each<[string, boolean]>([
		['public, max-age=10', true],
		['max-age=10', true],
		['s-maxage=10', true],
		['public, max-age=0, s-maxage=10', true],
		['public', false],
		['public, max-age=0', false],
		['private, max-age=10', false],
		['public, s-maxage=10, private', false],
		['no-store', false],
		['public, no-cache, max-age=10', false],
		['', false]
	])('cache-control: %s → %s', async (cache_control, kept) => {
		const r = rig();
		r.origin.headers = cache_control ? { 'cache-control': cache_control } : {};
		expect(await r.kept()).toBe(kept);
	});

	it.each<[number, boolean]>([
		[200, true],
		[204, true],
		[301, true],
		[302, true],
		[308, true],
		[404, true],
		[410, true],
		[403, false],
		[429, false],
		[500, false]
	])('a %i that says it may be kept → %s', async (status, kept) => {
		const r = rig();
		r.origin.status = status;
		expect(await r.kept()).toBe(kept);
	});

	it('never an answer that sets a cookie, unless it is told to cache everything', async () => {
		for (const [profile, kept] of [
			['rfc', false],
			['akamai', false],
			['cloudfront', false],
			['cloudflare', false],
			['hostile', true]
		] as const) {
			const r = rig(profile);
			r.origin.headers = { 'cache-control': 'public, max-age=10', 'set-cookie': 'a=1' };
			expect(await r.kept(), profile).toBe(kept);
		}
	});

	it('an answer to an authorized request only when it says public or s-maxage', async () => {
		const auth = { authorization: 'Bearer a' };
		const r = rig();
		r.origin.headers = { 'cache-control': 'max-age=10' };
		expect(await r.kept('/a', auth)).toBe(false);
		r.origin.headers = { 'cache-control': 's-maxage=10' };
		expect(await r.kept('/b', auth)).toBe(true);
	});

	it('nothing for the `none` profile, and nothing but a GET for any', async () => {
		expect(await rig('none').kept()).toBe(false);
		const r = rig();
		for (let i = 0; i < 2; i++)
			await r.cdn.fetch(new Request('https://app.test/a', { method: 'POST' }), r.origin.answer);
		expect(r.asked).toHaveLength(2);
	});
});

describe('how long', () => {
	it('s-maxage over max-age, with an Age header that counts up', async () => {
		const r = rig();
		r.origin.headers = { 'cache-control': 'max-age=1, s-maxage=10' };
		await r.get();
		r.wait(9);
		const hit = await r.get();
		expect(hit.outcome).toBe('hit');
		expect(hit.headers.get('age')).toBe('9');
		r.wait(1);
		expect((await r.get()).outcome).toBe('miss');
	});

	it('counts the Age a cache behind it already gave the answer', async () => {
		const r = rig();
		r.origin.headers = { 'cache-control': 'max-age=10', age: '8' };
		await r.get();
		r.wait(2);
		expect((await r.get()).outcome).toBe('miss');
	});

	it.each<[ProfileName, string, number]>([
		['rfc', 'cdn-cache-control', 100],
		['rfc', 'surrogate-control', 10],
		['akamai', 'edge-control', 100],
		['akamai', 'surrogate-control', 10],
		['akamai', 'cdn-cache-control', 10],
		['cloudflare', 'cdn-cache-control', 100],
		['cloudflare', 'cloudflare-cdn-cache-control', 100],
		['cloudfront', 'cdn-cache-control', 10],
		['cloudfront', 'surrogate-control', 10]
	])('%s given %s keeps the answer %is', async (profile, header, seconds) => {
		const r = rig(profile);
		r.origin.headers = { 'cache-control': 'max-age=10', [header]: 'max-age=100' };
		await r.get();
		r.wait(seconds - 1);
		expect((await r.get()).outcome).toBe('hit');
		r.wait(1);
		expect((await r.get()).outcome).toBe('miss');
	});

	it('a targeted header replaces cache-control whole, no-store included', async () => {
		const r = rig();
		r.origin.headers = { 'cache-control': 'public, max-age=10', 'cdn-cache-control': 'no-store' };
		expect(await r.kept()).toBe(false);
	});

	it('a surrogate-control that only announces ESI leaves cache-control in charge', async () => {
		const r = rig('akamai');
		r.origin.headers = { 'cache-control': 's-maxage=10', 'surrogate-control': 'content="ESI/1.0"' };
		expect(await r.kept()).toBe(true);
	});

	it('under `hostile`, an hour, whatever the answer says', async () => {
		const r = rig('hostile');
		r.origin.headers = { 'cache-control': 'no-store' };
		await r.get();
		r.wait(3599);
		expect((await r.get()).outcome).toBe('hit');
	});
});

describe('stale copies and revalidation', () => {
	it('a copy the origin confirmed with a 304 still names the visitor it was made for', async () => {
		const r = rig();
		r.origin.headers = { 'cache-control': 'public, no-cache', etag: '"a"' };
		await r.cdn.serve(
			new Request('https://app.test/a', { headers: { cookie: 'who=alice' } }),
			r.origin.answer
		);
		const served = await r.cdn.serve(
			new Request('https://app.test/a', { headers: { cookie: 'who=bob' } }),
			r.origin.answer
		);
		expect(served.outcome).toBe('revalidated');
		expect(served.made_for?.get('cookie')).toBe('who=alice');
	});

	it('stale-while-revalidate: serves the old copy at once and fetches the new one behind it', async () => {
		const r = rig();
		r.origin.headers = { 'cache-control': 'max-age=10, stale-while-revalidate=10' };
		await r.get();
		r.wait(15);
		expect(await r.get()).toMatchObject({ outcome: 'stale', body: 'answer 1' });
		await r.cdn.settled();
		expect(await r.get()).toMatchObject({ outcome: 'hit', body: 'answer 2' });
		r.wait(25);
		expect((await r.get()).outcome).toBe('miss');
	});

	it.each(['a 500', 'a dropped connection'])(
		'stale-if-error: %s is answered with the old copy, for as long as it allows',
		async (how) => {
			const r = rig();
			r.origin.headers = { 'cache-control': 'max-age=10, stale-if-error=10' };
			await r.get();
			r.wait(15);
			if (how === 'a 500') r.origin.status = 500;
			else r.origin.down = true;
			expect(await r.get()).toMatchObject({ outcome: 'stale', body: 'answer 1' });
			r.wait(10);
			if (how === 'a 500') expect((await r.get()).status).toBe(500);
			else await expect(r.get()).rejects.toThrow('origin down');
		}
	);

	it('a revalidation that fails behind a stale answer keeps the stale copy', async () => {
		const r = rig();
		r.origin.headers = { 'cache-control': 'max-age=10, stale-while-revalidate=10' };
		await r.get();
		r.wait(15);
		r.origin.down = true;
		expect((await r.get()).outcome).toBe('stale');
		await r.cdn.settled();
		expect(await r.get()).toMatchObject({ outcome: 'stale', body: 'answer 1' });
	});

	it('must-revalidate forbids both', async () => {
		const r = rig();
		r.origin.headers = {
			'cache-control': 'max-age=10, stale-while-revalidate=10, must-revalidate'
		};
		await r.get();
		r.wait(15);
		expect((await r.get()).outcome).toBe('miss');
	});

	it('asks the origin with its ETag once stale, and a 304 makes the copy fresh again', async () => {
		const r = rig();
		r.origin.headers = { 'cache-control': 'max-age=10', etag: '"v1"' };
		await r.get();
		r.wait(15);
		expect(await r.get()).toMatchObject({ outcome: 'revalidated', status: 200, body: 'answer 1' });
		expect(r.asked[1]!.headers.get('if-none-match')).toBe('"v1"');
		expect((await r.get()).outcome).toBe('hit');
	});

	it('no-cache with an ETag is kept but asked about every time', async () => {
		const r = rig();
		r.origin.headers = { 'cache-control': 'no-cache', etag: '"v1"' };
		await r.get();
		expect((await r.get()).outcome).toBe('revalidated');
		expect(r.asked).toHaveLength(2);
	});

	it('answers a visitor who has the copy with a 304, weak tags included', async () => {
		const r = rig();
		r.origin.headers = { 'cache-control': 'max-age=10', etag: '"v1"' };
		await r.get();
		expect(await r.get('/a', { 'if-none-match': 'W/"v1"' })).toMatchObject({
			status: 304,
			body: ''
		});
		expect((await r.get('/a', { 'if-none-match': '"v0"' })).status).toBe(200);
	});
});

describe('the key', () => {
	it('holds the query string, except under `hostile`', async () => {
		const r = rig();
		await r.get('/a?who=1');
		expect((await r.get('/a?who=2')).body).toBe('answer 2');
		const h = rig('hostile');
		await h.get('/a?who=1');
		expect((await h.get('/a?who=2')).body).toBe('answer 1');
	});

	it.each<[ProfileName, boolean]>([
		['rfc', true],
		['cloudfront', true],
		['vcl', true],
		['cloudflare', false],
		['hostile', false]
	])('%s keeps one copy per Vary header value: %s', async (profile, varies) => {
		const r = rig(profile);
		r.origin.headers = { 'cache-control': 's-maxage=10', vary: 'x-lang' };
		await r.get('/a', { 'x-lang': 'fr' });
		const en = await r.get('/a', { 'x-lang': 'en' });
		expect(en.body).toBe(varies ? 'answer 2' : 'answer 1');
		expect((await r.get('/a', { 'x-lang': 'fr' })).body).toBe('answer 1');
	});

	it('akamai keeps no answer that varies on anything but its encoding', async () => {
		const r = rig('akamai');
		r.origin.headers = { 'cache-control': 's-maxage=10', vary: 'og-key' };
		expect(await r.kept()).toBe(false);
		r.origin.headers = { 'cache-control': 's-maxage=10', vary: 'Accept-Encoding' };
		expect(await r.kept('/b')).toBe(true);
	});

	it('cloudfront keys on the og-key its cache policy forwards, and nothing else', async () => {
		const r = rig('cloudfront');
		r.origin.headers = { 'cache-control': 's-maxage=10' };
		await r.get('/a', { 'og-key': 'l.a', cookie: 'x=1' });
		expect((await r.get('/a', { 'og-key': 'l.a', cookie: 'x=2' })).body).toBe('answer 1');
		expect((await r.get('/a', { 'og-key': 'l.b' })).body).toBe('answer 2');
	});

	it('never keeps `Vary: *`', async () => {
		const r = rig();
		r.origin.headers = { 'cache-control': 's-maxage=10', vary: '*' };
		expect(await r.kept()).toBe(false);
	});
});

describe('collapsing', () => {
	const crowd = async (profile: ProfileName, cache_control: string) => {
		const r = rig(profile);
		r.origin.headers = { 'cache-control': cache_control };
		let open!: () => void;
		r.origin.gate = new Promise((resolve) => (open = resolve));
		const all = [r.get(), r.get(), r.get()];
		open();
		const bodies = (await Promise.all(all)).map((a) => a.body);
		return { origin_asked: r.asked.length, bodies };
	};

	it('concurrent misses of a shareable answer reach the origin once', async () => {
		expect(await crowd('akamai', 's-maxage=10')).toEqual({
			origin_asked: 1,
			bodies: ['answer 1', 'answer 1', 'answer 1']
		});
		expect((await crowd('rfc', 's-maxage=10')).origin_asked).toBe(3);
	});

	it('each waiter of a private answer gets its own from the origin', async () => {
		const { origin_asked, bodies } = await crowd('akamai', 'private, max-age=10');
		expect(origin_asked).toBe(3);
		expect(new Set(bodies).size).toBe(3);
	});
});

describe('eviction and purge', () => {
	it('past its capacity, drops the least recently used copy', async () => {
		const r = rig('rfc', { capacity: 2 });
		await r.get('/a');
		await r.get('/b');
		await r.get('/a');
		await r.get('/c');
		expect(r.cdn.paths().sort()).toEqual(['/a', '/c']);
	});

	it('by path, by subtree and all at once', async () => {
		const r = rig();
		for (const path of ['/fr/a', '/fr/b?x=1', '/french', '/en']) await r.get(path);
		r.cdn.purge({ path: '/en' });
		expect(r.cdn.paths().sort()).toEqual(['/fr/a', '/fr/b?x=1', '/french']);
		r.cdn.purge({ path: '/fr/*' });
		expect(r.cdn.paths()).toEqual(['/french']);
		r.cdn.purge();
		expect(r.cdn.paths()).toEqual([]);
	});

	it.each<[ProfileName, string | null]>([
		['akamai', 'edge-cache-tag'],
		['cloudflare', 'cache-tag'],
		['cloudfront', 'x-og-cache-tag'],
		['rfc', null]
	])('%s purges by the tags in %s', async (profile, header) => {
		expect(PROFILES[profile].tags).toBe(header);
		const r = rig(profile);
		r.origin.headers = {
			'cache-control': 's-maxage=10',
			'edge-cache-tag': 'news, home',
			'cache-tag': 'news,home',
			'x-og-cache-tag': 'news,home'
		};
		await r.get();
		r.cdn.purge({ tag: 'home' });
		expect(r.cdn.paths()).toHaveLength(header === null ? 1 : 0);
	});

	it('a tag out of the profile’s rules is dropped silently, so its purge reaches nothing', async () => {
		const r = rig('akamai');
		r.origin.headers = { 'cache-control': 's-maxage=10', 'edge-cache-tag': 'og:bad,good' };
		await r.get();
		r.cdn.purge({ tag: 'og:bad' });
		expect(r.cdn.paths()).toHaveLength(1);
		r.cdn.purge({ tag: 'good' });
		expect(r.cdn.paths()).toHaveLength(0);
	});

	it('akamai keeps the first 128 tags of an object, and no tag past 128 bytes', async () => {
		const r = rig('akamai');
		const many = Array.from({ length: 130 }, (_, i) => `t${i}`);
		r.origin.headers = {
			'cache-control': 's-maxage=10',
			'edge-cache-tag': [...many, 'x'.repeat(129)].join(',')
		};
		await r.get();
		for (const tag of ['t128', 'x'.repeat(129)]) {
			r.cdn.purge({ tag });
			expect(r.cdn.paths(), tag.slice(0, 8)).toHaveLength(1);
		}
		r.cdn.purge({ tag: 't127' });
		expect(r.cdn.paths()).toHaveLength(0);
	});

	it('cloudflare purges tags case-insensitively; akamai does not', async () => {
		for (const [profile, header, gone] of [
			['cloudflare', 'cache-tag', 0],
			['akamai', 'edge-cache-tag', 1]
		] as const) {
			const r = rig(profile);
			r.origin.headers = { 'cache-control': 's-maxage=10', [header]: 'News' };
			await r.get();
			r.cdn.purge({ tag: 'news' });
			expect(r.cdn.paths(), profile).toHaveLength(gone);
		}
	});

	it.each<[ProfileName, number, number]>([
		['cloudflare', 1000, 1024],
		['cloudfront', 50, 256],
		['akamai', 128, 128]
	])(
		'%s keeps the first %i tags of an object, each up to %i bytes',
		async (profile, max, bytes) => {
			const r = rig(profile);
			const header = PROFILES[profile].tags!;
			const kept = ['y'.repeat(bytes), ...Array.from({ length: max - 1 }, (_, i) => `t${i}`)];
			r.origin.headers = {
				'cache-control': 's-maxage=10',
				[header]: ['x'.repeat(bytes + 1), ...kept, 'over'].join(',')
			};
			await r.get();
			for (const tag of ['over', 'x'.repeat(bytes + 1)]) {
				r.cdn.purge({ tag });
				expect(r.cdn.paths(), tag.slice(0, 8)).toHaveLength(1);
			}
			r.cdn.purge({ tag: 'y'.repeat(bytes) });
			expect(r.cdn.paths()).toHaveLength(0);
		}
	);

	it('cloudflare and cloudfront keep any printable ASCII tag, colons included, and drop one with a byte outside it', async () => {
		for (const profile of ['cloudflare', 'cloudfront'] as const) {
			const r = rig(profile);
			const header = PROFILES[profile].tags!;
			r.origin.headers = { 'cache-control': 's-maxage=10', [header]: 'caf\u00e9,og:a' };
			await r.get();
			r.cdn.purge({ tag: 'caf\u00e9' });
			expect(r.cdn.paths(), profile).toHaveLength(1);
			r.cdn.purge({ tag: 'og:a' });
			expect(r.cdn.paths(), profile).toHaveLength(0);
		}
	});

	it('a delayed purge keeps serving the old copy until it lands, and spares newer ones', async () => {
		const r = rig('rfc', { purge_delay: 5000 });
		await r.get('/a');
		expect(r.cdn.purge()).toBe(true);
		await r.get('/b');
		r.wait(4);
		expect((await r.get('/a')).outcome).toBe('hit');
		r.wait(1);
		expect(r.cdn.paths()).toEqual(['/b']);
	});

	it('a failed purge says so and keeps the copy', async () => {
		const r = rig();
		await r.get();
		r.cdn.fail_purges(true);
		expect(r.cdn.purge()).toBe(false);
		expect((await r.get()).outcome).toBe('hit');
		r.cdn.fail_purges(false);
		expect(r.cdn.purge()).toBe(true);
		expect((await r.get()).outcome).toBe('miss');
	});
});

describe('ESI', () => {
	const shell = '<a><esi:remove>fallback</esi:remove><esi:include src="/hole?x=1&amp;y=2"/></a>';
	const origin = async (request: Request): Promise<Response> => {
		const url = new URL(request.url);
		if (url.pathname === '/hole')
			return new Response(`${url.search} for ${request.headers.get('cookie')}`, {
				headers: { 'cache-control': 'private' }
			});
		return new Response(shell, {
			headers: {
				'cache-control': 's-maxage=10',
				'surrogate-control': 'content="ESI/1.0"',
				etag: '"shell"'
			}
		});
	};
	const page = (cdn: FakeCdn, who: string, headers: Headers_ = {}) =>
		cdn.serve(
			new Request('https://app.test/page', { headers: { cookie: who, ...headers } }),
			origin
		);

	it('keeps the shell and fills its includes per visitor, with no validator on the result', async () => {
		const cdn = new FakeCdn('akamai', { now: () => 0 });
		for (const who of ['alice', 'bob']) {
			const served = await page(cdn, who, { 'if-none-match': '"shell"' });
			expect(await served.response.text()).toBe(`<a>?x=1&y=2 for ${who}</a>`);
			expect(served.response.status).toBe(200);
			expect(served.response.headers.has('etag')).toBe(false);
			expect(served.esi).toBe(true);
		}
		expect(cdn.includes).toBe(2);
		expect(cdn.hits).toBe(1);
	});

	it('leaves out an include its origin could not answer', async () => {
		const cdn = new FakeCdn('akamai', { now: () => 0 });
		const served = await cdn.fetch(new Request('https://app.test/page'), async (request) => {
			if (new URL(request.url).pathname === '/hole') throw new Error('origin down');
			return origin(request);
		});
		expect(await served.text()).toBe('<a></a>');
	});

	it('passes the tags through a CDN with no ESI', async () => {
		const cdn = new FakeCdn('cloudfront', { now: () => 0 });
		expect(await (await page(cdn, 'alice')).response.text()).toBe(shell);
	});
});

describe('a chain', () => {
	it('asks the one behind it on a miss, and both keep the answer', async () => {
		const outer = new FakeCdn('akamai', { now: () => 0 });
		const inner = new FakeCdn('cloudfront', { now: () => 0 });
		let asked = 0;
		const ask = chain(
			[outer, inner],
			async () => new Response(String(++asked), { headers: { 'cache-control': 's-maxage=10' } })
		);
		const get = async () => (await ask(new Request('https://app.test/a'))).text();
		await get();
		await get();
		expect([asked, outer.hits, inner.hits]).toEqual([1, 1, 0]);
		outer.purge();
		await get();
		expect([asked, inner.hits]).toEqual([1, 1]);
	});
});

describe('the profiles the postrender edge emulator reads (postrender spec §24.2)', () => {
	it('each edge profile names the runtime its edge half runs in, and how it forms its key', () => {
		expect(
			Object.fromEntries(
				Object.values(PROFILES).map((p) => [p.name, [p.runtime, JSON.stringify(p.key)]])
			)
		).toEqual({
			none: ['none', '{"headers":[]}'],
			rfc: ['none', '{"headers":[]}'],
			akamai: ['edgeworkers', '{"variable":"PMUSER_OG_KEY"}'],
			cloudfront: ['cloudfront', '{"headers":["og-key"]}'],
			cloudflare: ['workers', '"function"'],
			'cloudflare-workers-cache': ['workers', '"function"'],
			vcl: ['vcl', '{"headers":[]}'],
			'two-tier': ['cloudfront', '{"headers":["og-key"]}'],
			hostile: ['none', '{"headers":[]}']
		});
	});

	it('a profile with an edge runtime writes the log lines its CDN does', () => {
		for (const p of Object.values(PROFILES))
			expect(p.logs === null, p.name).toBe(p.runtime === 'none' || p.runtime === 'vcl');
		expect(PROFILES.cloudflare.logs?.subrequests).toBe(true);
		expect(PROFILES['cloudflare-workers-cache'].logs?.subrequests).toBe(false);
	});

	it('each edge runtime carries the limits its vendor sets, and only Workers runs again on an ESI include', () => {
		expect(
			Object.fromEntries(
				Object.values(PROFILES)
					.filter((p) => p.runtime !== 'none' && p.runtime !== 'vcl')
					.map((p) => [p.name, [p.limits, p.esiRunsFunction]])
			)
		).toEqual({
			akamai: [
				{ 'subrequests.basic': 2, 'subrequests.dynamic': 4, 'subrequests.enterprise': 10 },
				false
			],
			cloudfront: [{ networkCalls: 1, codeBytes: 10_240 }, false],
			cloudflare: [{ requestBudget: 50 }, true],
			'cloudflare-workers-cache': [{ requestBudget: 50 }, true],
			'two-tier': [{ networkCalls: 1, codeBytes: 10_240 }, false]
		});
	});

	it('only the two-tier profile has a cache between the edge and the origin, behind a proxy', () => {
		for (const p of Object.values(PROFILES))
			expect([p.innerTier, p.tls], p.name).toEqual(
				p.name === 'two-tier' ? ['rfc', 'proxy'] : [undefined, 'socket']
			);
	});
});
