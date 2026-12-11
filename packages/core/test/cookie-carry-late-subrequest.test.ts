/**
 * A cookie Kit's fetch copies from a sub-request the app answered is one of the request's own
 * writes (`CookieCarry.served`). Once a hook-served answer has left, such a write is refused with
 * `cookie_after_answer`, as a late `cookies.set` is, never dropped without a word (#2802).
 */
import { describe, expect, it } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { CookieCarry } from '../src/server/cookie-carry.ts';

function hook_event(sub: () => Response) {
	const cookies = {
		get: () => undefined,
		getAll: () => [],
		set() {},
		delete() {},
		serialize: (name: string, value: string, opts?: { path?: string }) =>
			`${name}=${value}; Path=${opts?.path ?? '/'}`
	};
	const event = {
		url: new URL('http://example.com/p'),
		request: new Request('http://example.com/p'),
		cookies,
		locals: {},
		isSubRequest: false,
		fetch: async () => sub()
	} as unknown as RequestEvent;
	return event;
}

const served = (line: string) => () =>
	CookieCarry.served(
		{ isSubRequest: true, request: new Request('http://example.com/api') } as RequestEvent,
		new Response('ok', { headers: { 'set-cookie': line } })
	);

describe('a cookie from a sub-request the app answered, after a hook-served answer left', () => {
	it('rejects the fetch with cookie_after_answer instead of being dropped without a word', async () => {
		const event = hook_event(served('session=late; Path=/'));
		CookieCarry.start(event);
		CookieCarry.send(event, new Response('page'));
		await expect(event.fetch('http://example.com/api')).rejects.toMatchObject({
			code: 'cookie_after_answer'
		});
	});

	it('is carried when it lands before the answer, and a later fetch that sets no cookie still answers', async () => {
		let line: string | null = 'session=early; Path=/';
		const event = hook_event(() => {
			const res = served(line ?? '')();
			if (line === null) res.headers.delete('set-cookie');
			return res;
		});
		CookieCarry.start(event);
		await event.fetch('http://example.com/api');
		expect(CookieCarry.send(event, new Response('page')).headers.getSetCookie()).toEqual([
			'session=early; Path=/'
		]);
		line = null;
		expect((await event.fetch('http://example.com/api')).status).toBe(200);
	});

	it('from anyone else, after the answer, answers as before: it was never the request’s', async () => {
		const event = hook_event(() => new Response('x', { headers: { 'set-cookie': 'a=1; Path=/' } }));
		CookieCarry.start(event);
		CookieCarry.send(event, new Response('page'));
		expect((await event.fetch('http://example.com/api')).status).toBe(200);
	});
});
