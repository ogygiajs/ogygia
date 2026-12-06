// A shared cache that serves a copy made for one visitor to another is a leak only when the bytes
// are that visitor's: a page the app marked public, the same for every cookie, may be served to
// anyone (#2569: seed 1000061256 found /server-shared-cache, made for no cookie and served to one
// with a locale cookie, with bytes that differed only in their per-response mark).
import { describe, expect, it } from 'vitest';
import { Cdn } from '../src/cdn.ts';
import type { Loop } from '../src/loop.ts';

const loop = { now: 0 } as Loop;
let made = 0;
const page = (body: (cookie: string) => string) => async (r: Request) =>
	new Response(body(r.headers.get('cookie') ?? ''), {
		headers: {
			'content-type': 'text/html',
			'cache-control': 'public, s-maxage=600',
			'x-sim-build': 'v1'
		}
	});
const ask = (cookie: string): Request =>
	new Request('https://app.test/p', cookie === '' ? {} : { headers: { cookie } });

describe('a copy served across cookies', () => {
	it('is no leak when the origin answers every visitor alike but for the response mark', async () => {
		const origin = page(() => `<script data-og-mark="${(made++).toString(16)}"></script><p>hi</p>`);
		const cdn = new Cdn(loop, (r) => origin(r));
		await cdn.fetch(ask(''), origin);
		const hit = await cdn.fetch(ask('hl_locale=en'), origin);
		expect(hit.headers.get('x-sim-cache')).toBe('hit');
		expect(cdn.crossed).toEqual([]);
	});

	it('is a leak when the bytes were made from the visitor the copy was made for', async () => {
		const origin = page((cookie) => `<p>${cookie}</p>`);
		const cdn = new Cdn(loop, (r) => origin(r));
		await cdn.fetch(ask('session=a'), origin);
		await cdn.fetch(ask('session=b'), origin);
		expect(cdn.crossed).toEqual([
			{
				url: 'https://app.test/p',
				made_for: 'session=a',
				served_to: 'session=b'
			}
		]);
	});

	it('is a leak when the origin answers again from a page store it kept', async () => {
		const origin = page(() => '<p>hi</p>');
		const cdn = new Cdn(loop, async (r) => {
			const kept = await origin(r);
			kept.headers.set('x-ogygia-postrender', 'hit');
			return kept;
		});
		await cdn.fetch(ask(''), origin);
		await cdn.fetch(ask('hl_locale=en'), origin);
		expect(cdn.crossed).toHaveLength(1);
	});

	it('is a leak when asking the origin again fails', async () => {
		const origin = page(() => '<p>hi</p>');
		const cdn = new Cdn(loop, () => Promise.reject(new Error('stopped')));
		await cdn.fetch(ask(''), origin);
		await cdn.fetch(ask('hl_locale=en'), origin);
		expect(cdn.crossed).toHaveLength(1);
	});

	it('is a leak when the origin can no longer be asked', async () => {
		const origin = page(() => '<p>hi</p>');
		const cdn = new Cdn(loop, () => null);
		await cdn.fetch(ask(''), origin);
		await cdn.fetch(ask('hl_locale=en'), origin);
		expect(cdn.crossed).toHaveLength(1);
	});
});
