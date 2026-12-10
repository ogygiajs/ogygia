/**
 * SvelteKit 3 lets an app call `cookies.set(name, value)` and `cookies.serialize(name, value)` with
 * no options (the path defaults to `/`), where Kit 2 asks for a path. The carry records each write
 * as it was made and sends it on an answer built outside `resolve`, so a write with no options is
 * carried like any other. The event is a stand-in for Kit 3's, with its cookie calls.
 */
import { describe, expect, it } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { CookieCarry } from '../src/server/cookie-carry.ts';

type Kit3Opts = { path?: string; domain?: string; maxAge?: number };

function kit3_event() {
	const jar = new Map<string, string>();
	const cookies = {
		get: (name: string) => jar.get(name),
		getAll: () => [...jar].map(([name, value]) => ({ name, value })),
		set(name: string, value: string, _opts?: Kit3Opts) {
			jar.set(name, value);
		},
		delete(name: string, opts?: Kit3Opts) {
			cookies.set(name, '', { ...opts, maxAge: 0 });
		},
		serialize: (name: string, value: string, opts: Kit3Opts = {}) =>
			`${name}=${value}; Path=${opts.path ?? '/'}${opts.maxAge === undefined ? '' : `; Max-Age=${opts.maxAge}`}`
	};
	const event = {
		url: new URL('http://x/page'),
		request: new Request('http://x/page'),
		cookies,
		locals: {},
		fetch
	} as unknown as RequestEvent;
	return { event, cookies };
}

describe('the cookie carry on SvelteKit 3', () => {
	it('carries a cookie set with no options, at Kit 3’s default path', () => {
		const { event, cookies } = kit3_event();
		CookieCarry.start(event);
		cookies.set('theme', 'dark');
		const res = CookieCarry.send(event, new Response('ok'));
		expect(res.headers.getSetCookie()).toEqual(['theme=dark; Path=/']);
	});

	it('carries a cookie deleted with no options', () => {
		const { event, cookies } = kit3_event();
		CookieCarry.start(event);
		cookies.delete('old');
		const res = CookieCarry.send(event, new Response('ok'));
		expect(res.headers.getSetCookie()).toEqual(['old=; Path=/; Max-Age=0']);
	});
});
