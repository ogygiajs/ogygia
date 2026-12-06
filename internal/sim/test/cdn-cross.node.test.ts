// A shared cache that serves a copy made for one visitor to another leaks only when the copy was
// made from a cookie the two do not share. #2569: seed 1000061256 found /server-shared-cache, a
// public page that reads no cookie, made for no cookie and served to one with a locale cookie.
import { describe, expect, it } from 'vitest';
import { Cdn } from '../src/cdn.ts';
import { Provenance } from '../src/cookie-reads.ts';
import type { Loop } from '../src/loop.ts';
import { answer, ask, type Ev } from './sim-render.ts';

const PUBLIC = { 'content-type': 'text/html', 'cache-control': 'public, s-maxage=600' };

class Clock {
	now = 0;
}

/** A CDN in front of an origin whose app renders `body`, each page with a mark of its own. */
function world(body: (e: Ev) => string, headers: Record<string, string> = PUBLIC) {
	const clock = new Clock();
	const made = new Provenance();
	const cdn = new Cdn(clock as unknown as Loop, (request, response) =>
		made.note(request, response)
	);
	let marks = 0;
	let asked = 0;
	const origin = async (r: Request) => {
		asked++;
		const { out } = await answer(r, (e) => `<i data-og-mark="${marks++}"></i>${body(e)}`);
		return new Response(out, { headers });
	};
	return {
		clock,
		cdn,
		made,
		origin,
		asked: () => asked,
		get: async (cookie: string) => (await cdn.fetch(ask(cookie), origin)).text()
	};
}

describe('a copy served across cookies', () => {
	it('is no leak when its render read no cookie (seed 1000061256)', async () => {
		const w = world(() => '<p>hi</p>');
		await w.get('');
		const hit = await w.cdn.fetch(ask('hl_locale=en'), w.origin);
		expect(hit.headers.get('x-sim-cache')).toBe('hit');
		expect(w.cdn.crossed).toEqual([]);
	});

	it('is no leak when every cookie it read is the same for both visitors', async () => {
		const w = world((e) => `<p>${e.cookies.get('hl_locale')}</p>`);
		await w.get('hl_locale=en; a=1');
		await w.get('a=2; hl_locale=en');
		expect(w.cdn.crossed).toEqual([]);
	});

	it('is a leak when a cookie it read differs between the two visitors', async () => {
		const w = world((e) => `<p>${e.cookies.get('session')}</p>`);
		await w.get('session=a');
		expect(await w.get('session=b')).toContain('<p>a</p>');
		expect(w.cdn.crossed).toEqual([
			{ url: 'https://app.test/p', made_for: 'session=a', served_to: 'session=b' }
		]);
	});

	it('is a leak when a cookie it read is missing for the other visitor', async () => {
		const w = world((e) => `<p>${e.cookies.get('session')}</p>`);
		await w.get('session=a');
		await w.get('hl_locale=en');
		expect(w.cdn.crossed).toHaveLength(1);
	});

	it('is a leak when it read every cookie at once', async () => {
		const w = world((e) => `<p>${e.cookies.getAll().length}</p>`);
		await w.get('session=a');
		await w.get('hl_locale=en');
		expect(w.cdn.crossed).toHaveLength(1);
	});

	it('is a leak when it read the cookie off a clone of the request', async () => {
		const w = world((e) => `<p>${e.request.clone().headers.get('cookie')}</p>`);
		await w.get('session=alice');
		expect(await w.get('session=bob')).toContain('alice');
		expect(w.cdn.crossed).toHaveLength(1);
	});

	it('is a leak when nobody knows what it was made from', async () => {
		const cdn = new Cdn(new Clock() as unknown as Loop, async () => ({
			made_for: '',
			reads: null
		}));
		const origin = async () => new Response('<p>hi</p>', { headers: PUBLIC });
		await cdn.fetch(ask(''), origin);
		await cdn.fetch(ask('hl_locale=en'), origin);
		expect(cdn.crossed).toHaveLength(1);
	});

	it('is no leak served back to the visitor it was made for, whatever it read', async () => {
		const w = world((e) => `<p>${e.cookies.getAll().length}</p>`);
		await w.get('session=a');
		await w.get('session=a');
		expect(w.cdn.crossed).toEqual([]);
	});

	it('never asks the origin again', async () => {
		const w = world((e) => `<p>${e.cookies.get('session')}</p>`);
		await w.get('session=a');
		await w.get('session=b');
		expect(w.asked()).toBe(1);
	});
});

describe('an earlier render the origin replays', () => {
	it("is made for its first visitor: a page store's copy of A's page, handed to B and then by the CDN to C, is caught at each", async () => {
		const clock = new Clock();
		const made = new Provenance();
		const cdn = new Cdn(clock as unknown as Loop, (request, response) =>
			made.note(request, response)
		);
		let kept: string | null = null;
		const origin = async (r: Request) => {
			const { out } = await answer(r, (e) =>
				kept === null ? (kept = `<i data-og-mark="1"></i><p>${e.cookies.get('session')}</p>`) : kept
			);
			return new Response(out, { headers: PUBLIC });
		};
		await cdn.fetch(ask('session=a'), origin);
		clock.now = 1_000_000;
		expect(await (await cdn.fetch(ask(''), origin)).text()).toContain('<p>a</p>');
		expect(await (await cdn.fetch(ask(''), origin)).text()).toContain('<p>a</p>');
		expect(cdn.crossed).toEqual([
			{ url: 'https://app.test/p', made_for: 'session=a', served_to: '' },
			{ url: 'https://app.test/p', made_for: 'session=a', served_to: '' }
		]);
	});

	it('is caught from a memo keyed by URL alone, replayed to B, then by the CDN to C', async () => {
		const clock = new Clock();
		const made = new Provenance();
		const cdn = new Cdn(clock as unknown as Loop, (request, response) =>
			made.note(request, response)
		);
		let memo: string | null = null;
		const origin = async (r: Request) => {
			const { out } = await answer(r, (e) => (memo ??= `<p>${e.cookies.get('session')}</p>`));
			return new Response(out, { headers: PUBLIC });
		};
		await cdn.fetch(ask('session=a'), origin);
		clock.now = 1_000_000;
		await cdn.fetch(ask('hl_locale=en'), origin);
		expect(await (await cdn.fetch(ask(''), origin)).text()).toBe('<p>a</p>');
		expect(cdn.crossed.map((c) => c.served_to)).toEqual(['hl_locale=en', '']);
	});

	it('is the render it kept even when that render reached no shared cache (a load pinned past the CDN)', async () => {
		const made = new Provenance();
		const kept = '<i data-og-mark="1"></i><p>hi</p>';
		const first = ask('session=a');
		await answer(first, () => kept);
		await made.note(first, new Response(kept));
		const replay = ask('');
		await answer(replay, () => kept, false);
		const by = await made.note(replay, new Response(kept));
		expect(by.made_for).toBe('session=a');
		expect(by.reads?.personal(by.made_for, '')).toBe(false);
	});

	it('is told from a fresh render that read as much, with the same bytes', async () => {
		const made = new Provenance();
		const body = (e: Ev) => (e.cookies.get('session'), '{"ok":true}');
		const a = ask('session=a');
		await answer(a, body);
		await made.note(a, new Response('{"ok":true}'));
		const b = ask('session=b');
		await answer(b, body);
		const by = await made.note(b, new Response('{"ok":true}'));
		expect(by.made_for).toBe('session=b');
	});

	it('misses a fragment kept without the cookie inside a fresh render (a known limit)', async () => {
		let fragment: string | null = null;
		const w = world((e) => (fragment ??= `<p>${e.cookies.get('session')}</p>`));
		await w.get('session=a');
		w.clock.now = 1_000_000;
		await w.get('');
		expect(await w.get('hl_locale=en')).toContain('<p>a</p>');
		expect(w.cdn.crossed.map((c) => c.served_to)).toEqual([]);
	});

	it('leaves an answer whose body broke its own', async () => {
		const made = new Provenance();
		const request = ask('session=a');
		await answer(request, () => '');
		const broken = new Response(new ReadableStream({ pull: (c) => c.error(new Error('cut')) }), {
			headers: PUBLIC
		});
		expect((await made.note(request, broken)).made_for).toBe('session=a');
	});
});
