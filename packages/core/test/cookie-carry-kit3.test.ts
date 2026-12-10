import { describe, expect, it } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { CookieCarry } from '../src/server/cookie-carry.ts';

type Kit3Opts = { path?: string; domain?: string; maxAge?: number };

function kit3_event() {
	const jar = new Map<string, string>();
	const serialized: Array<Kit3Opts | undefined> = [];
	const cookies = {
		get: (name: string) => jar.get(name),
		getAll: () => [...jar].map(([name, value]) => ({ name, value })),
		set(name: string, value: string, _opts?: Kit3Opts) {
			jar.set(name, value);
		},
		delete(name: string, opts?: Kit3Opts) {
			cookies.set(name, '', { ...opts, maxAge: 0 });
		},
		serialize(name: string, value: string, opts?: Kit3Opts) {
			serialized.push(opts);
			return `${name}=${value}`;
		}
	};
	const event = {
		url: new URL('http://x/page'),
		request: new Request('http://x/page'),
		cookies,
		locals: {},
		fetch
	} as unknown as RequestEvent;
	return { event, cookies, serialized };
}

describe('the cookie carry on SvelteKit 3', () => {
	it('carries a cookie set with no options, leaving its defaults to Kit 3’s own serialize (#2680)', () => {
		const { event, cookies, serialized } = kit3_event();
		CookieCarry.start(event);
		cookies.set('theme', 'dark');
		const res = CookieCarry.send(event, new Response('ok'));
		expect(res.headers.getSetCookie()).toEqual(['theme=dark']);
		expect(serialized, 'no options made up: Kit applies its own defaults').toEqual([undefined]);
	});
});
