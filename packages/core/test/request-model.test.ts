// THE REQUEST MODEL's parts, each alone: the owner registry (plugin/owners.ts), the read set's
// varies (plugin/reads.ts), the verdict (server/verdict.ts), chains, the visitor and the browser id
// (server/request-model.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { facts_of } from '../src/plugin/facts.ts';
import { OwnerRegistry, ownerHandle, owner_of, request_cookies } from '../src/plugin/owners.ts';
import { ReadSet, set_vary_keyed } from '../src/plugin/reads.ts';
import type { VaryOwner } from '../src/plugin/vary.ts';
import { vidLine } from '../src/edge-cookie.ts';
import { cookie_line } from '../src/server/cookie-line.ts';
import type { RequestEvent } from '@sveltejs/kit';
import {
	answer,
	app_vary,
	browser_id,
	browser_owner,
	chain_visitor,
	DEFAULT_VID,
	install_model,
	link_request,
	request_origin,
	type HandleModel
} from '../src/server/request-model.ts';
import {
	proved_by,
	source_hash,
	vary_member,
	VERDICT,
	write_verdict,
	type VerdictAsk
} from '../src/server/verdict.ts';
import { READ, readable } from '../src/readable.ts';
import { mint_ttl_sec } from '../src/server/shared-cache.ts';

const registry = (o: Partial<ConstructorParameters<typeof OwnerRegistry>[0]> = {}) =>
	new OwnerRegistry({ browser: browser_owner(), opted: true, ...o });

const model = (o: Partial<HandleModel> = {}): HandleModel => {
	const m: HandleModel = {
		registry: registry(),
		visitor: undefined,
		vid: DEFAULT_VID,
		secure: true,
		...o
	};
	install_model(m);
	return m;
};

const req = (url = 'https://app.test/p', headers: Record<string, string> = {}) =>
	new Request(url, { headers });

afterEach(() => set_vary_keyed(null));

describe('the owner registry', () => {
	it('two owners that claim one vary are refused with vary_owner_twice when the handle is made', () => {
		const a: VaryOwner = { prefix: 'flag@main:' };
		const b: VaryOwner = { prefix: 'flag@main:x' };
		expect(() => registry({ owners: [a, b] })).toThrow(/vary_owner_twice/);
	});

	it('two owners that both keep one cookie are refused with vary_owner_twice', () => {
		const a: VaryOwner = { prefix: 'a:', cookies: ['og-*'] };
		const b: VaryOwner = { prefix: 'b:', cookies: ['og-flags'] };
		expect(() => registry({ owners: [a, b] })).toThrow(/vary_owner_twice/);
	});

	it("an owner may not claim core's browser id cookie", () => {
		expect(() => registry({ owners: [{ prefix: 'a:', cookies: ['og-vid'] }] })).toThrow(
			/vary_owner_twice/
		);
	});

	it('a cookie or header that vary.cookies or vary.headers does not list varies per visitor, as before', () => {
		const r = registry({ cookies: ['theme'], headers: ['X-Region'] });
		expect(r.keyed('cookie:theme')).toBe(true);
		expect(r.keyed('cookie:session')).toBe(false);
		expect(r.keyed('header:x-region')).toBe(true);
		expect(r.keyed('header:accept-language')).toBe(false);
		expect(r.keyed('visitor:')).toBe(false);
	});

	it("each edge source yields that vary's value alone: a listed cookie is carried by itself", () => {
		const r = registry({ cookies: ['theme'], headers: ['x-region'] });
		expect(r.carrier('cookie:theme')).toEqual({ edge: [{ cookie: 'theme' }] });
		expect(r.carrier('header:x-region')).toEqual({ edge: [{ header: 'x-region' }] });
		expect(r.carrier('cookie:other')).toBeUndefined();
	});

	it('a request is credentialed by authorization or by a cookie no owner owns, unlisted and not inert', () => {
		const r = registry({
			cookies: ['theme'],
			inert: ['_ga*'],
			owners: [{ prefix: 'f:', cookies: ['og-f'] }]
		});
		expect(r.credentialed(req())).toBe(false);
		expect(
			r.credentialed(req(undefined, { cookie: 'theme=dark; _ga_1=x; og-f=1; og-vid=abcdefgh' }))
		).toBe(false);
		expect(r.credentialed(req(undefined, { cookie: 'session=s' }))).toBe(true);
		expect(r.credentialed(req(undefined, { authorization: 'Bearer t' }))).toBe(true);
	});

	it('a listed query parameter is part of the resource, not a vary', () => {
		const r = registry({ query: ['page', 'sort'] });
		expect(r.listedQuery(new URL('https://app.test/l?sort=a&page=2&utm=x'))).toEqual({
			listed: [
				['page', '2'],
				['sort', 'a']
			],
			unlisted: ['utm']
		});
		expect(r.keyed('query:page')).toBe(false);
	});

	it('a handle names the owner it was made for, and only that one', () => {
		const owner: VaryOwner = { prefix: 'p:' };
		const handle = ownerHandle(owner);
		expect(owner_of(handle)).toBe(owner);
		expect(handle.prefix).toBe('p:');
		expect(owner_of({ prefix: 'p:' } as never)).toBeUndefined();
	});

	it('a cookie whose value does not decode is read as it came, as Kit reads it', () => {
		const cookies = request_cookies(req('https://app.test/p', { cookie: 'a=100%; b=%41' }));
		expect(cookies.get('a')).toBe('100%');
		expect(cookies.get('b')).toBe('A');
	});
});

describe("the read set's varies", () => {
	it('a vary noted with a value is keyed when its owner recomputes it, per visitor otherwise', () => {
		set_vary_keyed((name) => name.startsWith('k:'));
		const reads = new ReadSet();
		reads.vary('k:a', '1');
		reads.vary('u:b', '2');
		expect([...reads.varies]).toEqual([
			['k:a', '1'],
			['u:b', null]
		]);
		expect(reads.perVisitor).toBe('u:b');
	});

	it('a second, different value for one vary in one set makes it per visitor', () => {
		set_vary_keyed(() => true);
		const reads = new ReadSet();
		reads.vary('k:a', '1');
		reads.vary('k:a', '1');
		expect(reads.perVisitor).toBe(null);
		reads.vary('k:a', '2');
		expect(reads.varies.get('k:a')).toBe(null);
		expect(reads.perVisitor).toBe('k:a twice');
	});
});

describe('the verdict', () => {
	const ask = (o: Partial<VerdictAsk>): VerdictAsk => ({
		personal: false,
		varies: 'none',
		grant: 'null',
		proved: false,
		app: 'set',
		...o
	});

	it('an app with no varies, no persisted state and no page store gets its headers as it set them', () => {
		for (const app of ['none', 'set', 'closed'] as const)
			expect(VERDICT.decide(ask({ app }))).toBe('unchanged');
	});

	it('an answer that persists state is private, no-store', () => {
		expect(
			VERDICT.decide(ask({ personal: true, varies: 'keyed', grant: 'grant', proved: true }))
		).toBe('personal');
		const h = new Headers({ 'cache-control': 'public, max-age=60' });
		write_verdict(h, { row: 'personal', keyed: [], grant: null, app: null, cap: Infinity });
		expect(h.get('cache-control')).toBe('private, no-store');
	});

	it('an answer that read a per-visitor vary is private, with or without a page store', () => {
		for (const grant of ['null', 'grant', 'refused'] as const)
			for (const app of ['none', 'set', 'closed'] as const)
				expect(VERDICT.decide(ask({ varies: 'per_visitor', grant, app }))).toMatch(
					grant !== 'null' && app === 'none' ? /^no_store$/ : /^private$/
				);
	});

	it('a per-visitor answer a page store saw, with no cache-control of the app, stays private, no-store', () => {
		model();
		for (const grant of ['refused', { sMaxage: 300, tags: [], headers: {} }] as const) {
			const request = req();
			app_vary(request, 'u:x');
			facts_of(request).grant = grant;
			const event = { request, url: new URL(request.url) } as unknown as RequestEvent;
			const res = answer(event, new Response('page'));
			expect(res.headers.get('cache-control')).toBe('private, no-store');
		}
	});

	it('a second answer to the same request goes out as it was: only the first carries the verdict', () => {
		model();
		const request = req();
		app_vary(request, 'u:x');
		const event = { request, url: new URL(request.url) } as unknown as RequestEvent;
		expect(answer(event, new Response('page')).headers.get('cache-control')).toBe(
			'private, max-age=0'
		);
		const again = new Response('again', { headers: { 'cache-control': 'public, s-maxage=3600' } });
		expect(answer(event, again)).toBe(again);
		expect(again.headers.get('cache-control')).toBe('public, s-maxage=3600');
	});

	it('a per-visitor answer the app made public leaves private, max-age=0, its targeted fields dropped', () => {
		model();
		for (const grant of [null, 'refused'] as const) {
			const request = req();
			app_vary(request, 'u:x');
			facts_of(request).grant = grant;
			const event = { request, url: new URL(request.url) } as unknown as RequestEvent;
			const res = answer(
				event,
				new Response('page', {
					headers: { 'cache-control': 'public, s-maxage=3600', 'cdn-cache-control': 'max-age=3600' }
				})
			);
			expect(res.headers.get('cache-control')).toBe('private, max-age=0');
			expect(res.headers.has('cdn-cache-control')).toBe(false);
		}
	});

	it('a vary the same for every request leaves the app headers, and a grant of it is public, capped at its changesAt', () => {
		const soon = Date.now() + 30_000;
		const owner: VaryOwner = {
			prefix: 'pf:',
			recompute: () => 'on',
			carrier: () => ({ same: true }),
			changesAt: () => soon
		};
		model({ registry: registry({ owners: [owner] }) });
		const leave = (grant: Parameters<typeof write_verdict>[1]['grant'] | 'refused') => {
			const request = req();
			app_vary(request, 'pf:panel', 'on');
			facts_of(request).grant = grant;
			const event = { request, url: new URL(request.url) } as unknown as RequestEvent;
			return answer(
				event,
				new Response('page', {
					headers: grant === null ? { 'cache-control': 'public, s-maxage=3600' } : {}
				})
			);
		};
		expect(leave(null).headers.get('cache-control')).toBe('public, s-maxage=3600');
		const granted = leave({ sMaxage: 300, sie: 600, headers: {}, tags: [], until: soon });
		expect(granted.headers.get('cache-control')).toBe('public, s-maxage=30, stale-if-error=30');
		expect(granted.headers.has('vary')).toBe(false);
	});

	it('a keyed answer is private unless its edge proved it, on every answer path', () => {
		for (const grant of ['null', 'grant', 'refused'] as const)
			expect(VERDICT.decide(ask({ varies: 'keyed', grant }))).toBe('private');
		expect(VERDICT.decide(ask({ varies: 'keyed', grant: 'grant', proved: true }))).toBe('proved');
	});

	it('a keyed private answer keeps the max-age the app set before any plugin ran', () => {
		const h = new Headers({
			'cache-control': 'public, max-age=60, s-maxage=600',
			'cdn-cache-control': 'max-age=600'
		});
		write_verdict(h, {
			row: 'private',
			keyed: [{ kind: 'cookie' }],
			grant: null,
			app: 'public, max-age=60, s-maxage=600',
			cap: Infinity
		});
		expect(h.get('cache-control')).toBe('private, max-age=60');
		expect(h.get('vary')).toBe('Cookie');
		expect(h.has('cdn-cache-control')).toBe(false);
	});

	it("a private keyed answer drops every targeted cache field, a named CDN's own included", () => {
		const h = new Headers({
			'cache-control': 'public, max-age=60',
			'cdn-cache-control': 'max-age=600',
			'example-cdn-cache-control': 'max-age=600',
			'x-cdn-cache-control-note': 'kept'
		});
		write_verdict(h, {
			row: 'private',
			keyed: [{ kind: 'cookie' }],
			grant: null,
			app: 'public, max-age=60',
			cap: Infinity
		});
		expect(h.has('cdn-cache-control')).toBe(false);
		expect(h.has('example-cdn-cache-control')).toBe(false);
		expect(h.get('x-cdn-cache-control-note')).toBe('kept');
	});

	it("a private keyed answer's Vary names what its keyed varies were read from, and nothing else", () => {
		const h = new Headers();
		write_verdict(h, {
			row: 'private',
			keyed: [{ kind: 'header', name: 'x-region' }],
			grant: null,
			app: 'max-age=60',
			cap: Infinity
		});
		// (a header the browser cache cannot see as the edge does: never fresh in the browser)
		expect(h.get('cache-control')).toBe('private, max-age=0');
		expect(h.get('vary')).toBe('x-region');
	});

	it('a proved public answer carries Vary: og-key and never Vary: Cookie, capped at the earliest changesAt', () => {
		const h = new Headers({ vary: 'Cookie, Accept-Encoding' });
		write_verdict(h, {
			row: 'proved',
			keyed: [{ kind: 'cookie' }],
			grant: { sMaxage: 600, swr: 60, headers: {}, tags: [] },
			app: null,
			cap: 30
		});
		expect(h.get('cache-control')).toBe(
			'public, max-age=0, s-maxage=30, stale-while-revalidate=30'
		);
		expect(h.get('vary')).toBe('Accept-Encoding, og-key');
	});

	it("the edge proves a keyed vary only with its value and this build's source hash, on a proved connection", () => {
		const carrier = { edge: [{ cookie: 'theme' }] };
		const keyed = [{ name: 'cookie:theme', value: 'dark', carrier, changesAt: Infinity }];
		const hash = source_hash('cookie:theme', carrier, DEFAULT_VID);
		const edge = (value: string, h = hash) => ({
			varies: new Map([['cookie:theme', value]]),
			sources: new Map([['cookie:theme', h]]),
			resource: '/p'
		});
		const q = { resource: '/p', listed: false, unlisted: false };
		expect(proved_by(edge('dark'), true, keyed, DEFAULT_VID, q)).toBe(true);
		expect(proved_by(edge('dark'), false, keyed, DEFAULT_VID, q)).toBe(false);
		expect(proved_by(edge('light'), true, keyed, DEFAULT_VID, q)).toBe(false);
		expect(proved_by(edge('dark', 'zz'), true, keyed, DEFAULT_VID, q)).toBe(false);
		expect(vary_member('cookie:theme', carrier, DEFAULT_VID)).toBe(
			`"cookie:theme";c="theme";x="${hash}"`
		);
	});
});

describe('chains, the visitor and the browser id', () => {
	it('the visitor is asked once per chain, at its root; for a stranger it is nobody', () => {
		const visitor = vi.fn(() => ({ sub: 'u1' }));
		model({ visitor });
		const root = req();
		const forward = req('https://app.test/f');
		const stranger = req('https://app.test/s');
		link_request(forward, root, 'forward');
		link_request(stranger, root, 'stranger');
		expect(chain_visitor(root)).toEqual({ sub: 'u1' });
		expect(chain_visitor(forward)).toEqual({ sub: 'u1' });
		expect(chain_visitor(stranger)).toBeUndefined();
		expect(visitor).toHaveBeenCalledTimes(1);
		expect(request_origin(forward).root).toBe(root);
		expect(request_origin(forward).kind).toBe('forward');
		expect(request_origin(forward).id).toBe(request_origin(root).id);
	});

	it('a visitor function that throws is said once and reads as nobody', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		model({
			visitor: () => {
				throw new Error('no session store');
			}
		});
		expect(chain_visitor(req())).toBeUndefined();
		expect(chain_visitor(req())).toBeUndefined();
		expect(warn.mock.calls.filter((c) => String(c[0]).includes('visitor_failed'))).toHaveLength(1);
		warn.mockRestore();
	});

	it('the browser id is minted once per chain, and persisted with the bytes vidLine writes', () => {
		const m = model();
		const root = req();
		const id = browser_id(root)!;
		expect(id).toMatch(/^[0-9a-f]{32}$/);
		expect(browser_id(root)).toBe(id);
		const lines = browser_owner().persist!(root);
		expect(lines).toHaveLength(1);
		expect(cookie_line(lines[0]!, m.secure)).toBe(vidLine(id, 400));
		expect(lines[0]!.why).toBe('mint');
	});

	it('a browser id the browser sent is used as it is and never persisted again', () => {
		model();
		const root = req(undefined, { cookie: 'og-vid=0123456789abcdef' });
		expect(browser_id(root)).toBe('0123456789abcdef');
		expect(browser_owner().persist!(root)).toEqual([]);
	});

	it('the browser id never mints in a forward, stranger or warm chain', () => {
		model();
		const root = req(undefined, { 'x-ogygia-purpose': 'warm' });
		expect(browser_id(root)).toBeUndefined();
		const parent = req();
		const child = req('https://app.test/c');
		link_request(child, parent, 'forward');
		expect(browser_id(child)).toBeUndefined();
	});

	it('without the consent cookie VidMint requires, nothing is minted', () => {
		model({ vid: { days: 30, requires: { cookie: 'consent', value: 'yes' } } });
		expect(browser_id(req())).toBeUndefined();
		expect(browser_id(req(undefined, { cookie: 'consent=no' }))).toBeUndefined();
		const given = req(undefined, { cookie: 'consent=yes' });
		const id = browser_id(given)!;
		expect(cookie_line(browser_owner().persist!(given)[0]!, true)).toBe(vidLine(id, 30));
	});

	it("a request's facts start with no answer: no status, no persisted lines", () => {
		const facts = facts_of(req());
		expect(facts.status).toBe(null);
		expect(facts.persisted).toEqual([]);
		expect(facts.grant).toBe(null);
	});
});

describe('readable', () => {
	it('a Readable answers through READ, a promise even for a sync read', async () => {
		const r = readable(({ request }) => new URL(request.url).pathname);
		const got = r[READ]({ request: req() });
		expect(got).toBeInstanceOf(Promise);
		expect(await got).toBe('/p');
		expect(READ).toBe(Symbol.for('ogygia.read'));
	});
});

describe('hole lifetimes', () => {
	it('a page that read a keyed vary does not sign its holes for the app s-maxage', () => {
		expect(
			mint_ttl_sec({ stored: false, session: '', shared: 600, region_ttl: 60, keyed: true })
		).toBe(60);
		expect(mint_ttl_sec({ stored: false, session: '', shared: 600, region_ttl: 60 })).toBe(1200);
	});
});
