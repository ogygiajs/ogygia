// A shared cache that serves a copy made for one visitor to another leaks only when the copy was
// made from a cookie the two do not share. #2569: seed 1000061256 found /server-shared-cache, a
// public page that reads no cookie, made for no cookie and served to one with a locale cookie.
import { describe, expect, it } from 'vitest';
import { Cdn } from '../src/cdn.ts';
import { CookieReads, KeptReads } from '../src/cookie-reads.ts';
import type { Loop } from '../src/loop.ts';

const PUBLIC = { 'content-type': 'text/html', 'cache-control': 'public, s-maxage=600' };

function read(...names: string[]): CookieReads {
	const reads = new CookieReads();
	reads.watched = true;
	for (const name of names) reads.names.add(name);
	return reads;
}

function read_all(): CookieReads {
	const reads = read();
	reads.all = true;
	return reads;
}

const ask = (cookie: string, path = '/p'): Request =>
	new Request(`https://app.test${path}`, cookie === '' ? {} : { headers: { cookie } });

/** Stores one copy made for `first`, then serves `second` from it. */
async function cross(reads: CookieReads | null, first: string, second: string) {
	let asked = 0;
	const origin = async (r: Request) => {
		asked++;
		return new Response(`<p>${r.headers.get('cookie') ?? ''}</p>`, { headers: PUBLIC });
	};
	const cdn = new Cdn({ now: 0 } as Loop, () => reads);
	await cdn.fetch(ask(first), origin);
	const hit = await cdn.fetch(ask(second), origin);
	return { cdn, hit, asked };
}

describe('a copy served across cookies', () => {
	it('is no leak when its render read no cookie (seed 1000061256)', async () => {
		const { cdn, hit } = await cross(read(), '', 'hl_locale=en');
		expect(hit.headers.get('x-sim-cache')).toBe('hit');
		expect(cdn.crossed).toEqual([]);
	});

	it('is no leak when every cookie it read is the same for both visitors', async () => {
		const { cdn } = await cross(read('hl_locale'), 'hl_locale=en; a=1', 'a=2; hl_locale=en');
		expect(cdn.crossed).toEqual([]);
	});

	it('is a leak when a cookie it read differs between the two visitors', async () => {
		const { cdn } = await cross(read('session'), 'session=a', 'session=b');
		expect(cdn.crossed).toEqual([
			{ url: 'https://app.test/p', made_for: 'session=a', served_to: 'session=b' }
		]);
	});

	it('is a leak when a cookie it read is missing for the other visitor', async () => {
		const { cdn } = await cross(read('session'), 'session=a', 'hl_locale=en');
		expect(cdn.crossed).toHaveLength(1);
	});

	it('is a leak when it read every cookie at once', async () => {
		const { cdn } = await cross(read_all(), 'session=a', 'hl_locale=en');
		expect(cdn.crossed).toHaveLength(1);
	});

	it('is a leak when its app never said what it read', async () => {
		const { cdn } = await cross(new CookieReads(), '', 'hl_locale=en');
		expect(cdn.crossed).toHaveLength(1);
	});

	it('is a leak when nobody knows what it was made from', async () => {
		const { cdn } = await cross(null, '', 'hl_locale=en');
		expect(cdn.crossed).toHaveLength(1);
	});

	it('is no leak served back to the visitor it was made for, whatever it read', async () => {
		const { cdn } = await cross(null, 'session=a', 'session=a');
		expect(cdn.crossed).toEqual([]);
	});

	it('never asks the origin again', async () => {
		const { asked } = await cross(read('session'), 'session=a', 'session=b');
		expect(asked).toBe(1);
	});
});

describe("a page store's kept copy", () => {
	const answer = (via: string | null, etag: string | null): Response => {
		const headers = new Headers(PUBLIC);
		if (via !== null) headers.set('x-ogygia-postrender', via);
		if (etag !== null) headers.set('etag', etag);
		return new Response('<p>kept</p>', { headers });
	};

	it('was made from what the render it kept read', () => {
		const kept = new KeptReads();
		const render = read('session');
		expect(kept.of(answer('stored', '"e1"'), render)).toBe(render);
		expect(kept.of(answer('hit', '"e1"'), read())).toBe(render);
		expect(kept.of(answer('join', '"e1"'), read())).toBe(render);
	});

	it('was made from what nobody knows when its render was not seen', () => {
		const kept = new KeptReads();
		expect(kept.of(answer('hit', '"e2"'), read())).toBeNull();
		expect(kept.of(answer('hit', null), read())).toBeNull();
	});

	it('leaves a fresh render its own reads', () => {
		const render = read('a');
		expect(new KeptReads().of(answer(null, '"e3"'), render)).toBe(render);
	});
});
