import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CookieReads, noting_reads, read_nothing, reads_of_request } from '../src/cookie-reads.ts';
import { answer, ask } from './sim-render.ts';

describe("a render's cookie reads", () => {
	it('name each cookie it gets, from an app that handed its event over', async () => {
		const { reads } = await answer(ask('a=1'), (e) => String(e.cookies.get('hl_locale')));
		expect(reads.watched).toBe(true);
		expect([...reads.names]).toEqual(['hl_locale']);
		expect(reads.all).toBe(false);
	});

	it('are every cookie when it gets them all', async () => {
		const { reads } = await answer(ask('a=1'), (e) => JSON.stringify(e.cookies.getAll()));
		expect(reads.all).toBe(true);
	});

	it('are every cookie when it reads the cookie header one was sent in', async () => {
		const { reads } = await answer(ask('a=1'), (e) => e.request.headers.get('Cookie') ?? '');
		expect(reads.all).toBe(true);
		expect((await answer(ask('a=1'), (e) => e.request.headers.get('accept') ?? '')).reads.all).toBe(
			false
		);
	});

	it('are every cookie when it reads every header while a cookie is there', async () => {
		expect((await answer(ask('a=1'), (e) => String([...e.request.headers]))).reads.all).toBe(true);
		expect(
			(await answer(ask('a=1'), (e) => String([...e.request.headers.entries()]))).reads.all
		).toBe(true);
	});

	it('are whether a cookie was sent when it reads the header, or every header, with none there', async () => {
		for (const read of [
			(e: { request: Request }) => e.request.headers.get('cookie') ?? '',
			(e: { request: Request }) => String([...e.request.headers])
		]) {
			const { reads } = await answer(ask(''), read);
			expect(reads.all).toBe(false);
			expect(reads.presence).toBe(true);
			expect(reads.personal('', 'session=b')).toBe(true);
		}
	});

	it('are whether a cookie was sent when it asks if the header is there', async () => {
		const { reads } = await answer(ask('a=1'), (e) => String(e.request.headers.has('cookie')));
		expect(reads.all).toBe(false);
		expect(reads.personal('a=1', 'a=2')).toBe(false);
		expect(reads.personal('a=1', '')).toBe(true);
	});

	it("count a read off the request's clone, and off a clone of that", async () => {
		const once = await answer(ask('session=a'), (e) => e.request.clone().headers.get('cookie')!);
		expect(once.out).toBe('session=a');
		expect(once.reads.personal('session=a', 'session=b')).toBe(true);
		const twice = await answer(ask('session=a'), (e) =>
			String([...e.request.clone().clone().headers])
		);
		expect(twice.reads.all).toBe(true);
	});

	it('count a read off new Headers(request.headers), which reads every header', async () => {
		const { reads } = await answer(ask('session=a'), (e) =>
			new Headers(e.request.headers).get('cookie')!
		);
		expect(reads.personal('session=a', 'session=b')).toBe(true);
	});

	it('miss a read off new Request(request) or through Headers.prototype (a known limit)', async () => {
		const copied = await answer(ask('session=a'), (e) =>
			new Request(e.request).headers.get('cookie')!
		);
		const by_prototype = await answer(ask('session=a'), (e) =>
			Headers.prototype.get.call(e.request.headers, 'cookie')!
		);
		expect(copied.out).toBe('session=a');
		expect(copied.reads.personal('session=a', 'session=b')).toBe(false);
		expect(by_prototype.reads.personal('session=a', 'session=b')).toBe(false);
	});

	it('count a read made after the answer returned, while its body streams', async () => {
		let later!: Promise<void>;
		const { reads } = await answer(ask('a=1'), (e) => {
			later = new Promise((done) => setTimeout(() => (e.cookies.get('late'), done()), 1));
			return '';
		});
		await later;
		expect([...reads.names]).toEqual(['late']);
	});

	it('count what a request it sends another server with cookies on reads', async () => {
		const { reads } = await answer(ask('session=a'), async () => {
			const inner = await answer(ask('session=a', '/api'), (e) => String(e.cookies.get('session')));
			return inner.out;
		});
		expect([...reads.names]).toEqual(['session']);
		expect(reads.personal('session=a', 'session=b')).toBe(true);
	});

	it('are unknown when a request it sends with cookies on reaches an app that never hands its event over', async () => {
		const { reads } = await answer(ask('session=a'), async () => {
			const inner = await answer(ask('session=a', '/api'), () => 'x', false);
			return inner.out;
		});
		expect(reads.unseen).toBe(true);
		expect(reads.personal('session=a', 'session=b')).toBe(true);
	});

	it('leave out what a request it sends with no cookie on reads', async () => {
		const { reads } = await answer(ask('session=a'), async () => {
			const inner = await answer(
				ask('', 'https://peer.test/x'),
				(e) => String(e.cookies.get('x')),
				false
			);
			return inner.out;
		});
		expect(reads.unseen).toBe(false);
		expect(reads.names.size).toBe(0);
	});

	it('are unknown when the app never hands its event over', async () => {
		const { reads } = await answer(ask('a=1'), (e) => String(e.cookies.get('session')), false);
		expect(reads.watched).toBe(false);
		expect(reads.personal('session=a', 'session=b')).toBe(true);
	});

	it('are none for a file the server sends as it is', async () => {
		const request = ask('a=1');
		await noting_reads(request, async () => read_nothing());
		expect(reads_of_request(request)!.personal('', 'a=1')).toBe(false);
	});

	it('compare the first value of a name, as Kit reads a cookie', async () => {
		const { reads } = await answer(ask('session=a; session=z'), (e) =>
			String(e.cookies.get('session'))
		);
		expect(reads.personal('session=a; session=z', 'session=b; session=z')).toBe(true);
		expect(reads.personal('session=a; session=z', 'session=a; session=y')).toBe(false);
	});

	it('make no answer personal to the visitor it was made for, even when unknown', () => {
		expect(new CookieReads().personal('session=a', 'session=a')).toBe(false);
	});

	it("are handed over by each simulated app's handle, before any of the app's own", () => {
		const hooks = (path: string): string =>
			readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
		for (const text of [
			hooks('../../../apps/palaestra/src/hooks.server.ts'),
			hooks('../src/builds.ts')
		]) {
			expect(text).toContain('__ogygia_sim_watch?.(event)');
			expect(text).toMatch(/sequence\(\s*sim_cookie_reads,/);
		}
		// (a page store's own read of whether a cookie was sent decides what it keeps, not the bytes:
		// its replays are found by their bytes, Provenance)
		const generated = hooks('../../../apps/sim-gen/src/hooks.server.ts');
		expect(generated).toContain('__ogygia_sim_watch?.(event)');
		expect(generated).toMatch(
			/sequence\(\s*postrender\.handle\(\{ store \}\),\s*sim_cookie_reads,/
		);
	});
});

describe("a render's reads take in an earlier render's", () => {
	const reads = (set: (r: CookieReads) => void): CookieReads => {
		const r = new CookieReads();
		r.watched = true;
		set(r);
		return r;
	};
	const named = (...names: string[]) => reads((r) => names.forEach((n) => r.name(n)));

	it('when it read every cookie the earlier one did', () => {
		expect(named('a', 'b').covers(named('a'))).toBe(true);
		expect(named('a').covers(named('a', 'b'))).toBe(false);
	});

	it('only when it read every cookie too, if the earlier one read them all', () => {
		const all = reads((r) => r.every());
		expect(named('a').covers(all)).toBe(false);
		expect(reads((r) => r.every()).covers(all)).toBe(true);
	});

	it('only when it learned whether a cookie was sent too, if the earlier one did', () => {
		const presence = reads((r) => r.sent());
		expect(named().covers(presence)).toBe(false);
		expect(reads((r) => r.sent()).covers(presence)).toBe(true);
	});

	it('never when what it read is partly unseen, or when the earlier one was', () => {
		expect(reads((r) => r.lost()).covers(named())).toBe(false);
		expect(reads((r) => r.every()).covers(reads((r) => r.lost()))).toBe(true);
		expect(named('a').covers(reads((r) => r.lost()))).toBe(false);
	});
});
