// The cookie record ogygia's handle starts on every request (`CookieCarry.start`): `cookies.set`
// and `event.fetch` wrapped, each write pushed to an array. Then the cold side, a route table that
// answers from the hook (`CookieCarry.send`): the carry and its machine built, every write
// serialized once under Kit's key, a sub-request's set-cookie read, a `.html` path's twin, a late
// write refused. The event is a stand-in for Kit's, with its cookie calls.
import { bench } from '@bench/heisenbench/bench';
import type { RequestEvent } from '@sveltejs/kit';
import { end_request_scope, request_scope } from '../src/plugin/request-scope.ts';
import { CookieCarry } from '../src/server/cookie-carry.ts';

type Opts = { path: string; domain?: string; maxAge?: number; encode?: (v: string) => string };

function kit_event(path: string): RequestEvent {
	const url = new URL(`http://example.test${path}`);
	const at = (p: string) => new URL(p, url).pathname;
	const cookies = {
		get: () => undefined,
		getAll: () => [],
		set: (_name: string, _value: string, _opts: Opts) => {},
		delete: (_name: string, _opts: Opts) => {},
		serialize: (name: string, value: string, opts: Opts) =>
			`${name}=${(opts.encode ?? encodeURIComponent)(value)}; Path=${at(opts.path)}${opts.maxAge === undefined ? '' : `; Max-Age=${opts.maxAge}`}`
	};
	const fetch = async (input: RequestInfo | URL) => {
		const to = new URL(String(input), url);
		const sub = { isSubRequest: true, request: new Request(to) } as unknown as RequestEvent;
		return to.pathname === '/api/login'
			? CookieCarry.served(
					sub,
					new Response('{}', {
						headers: { 'set-cookie': 'sub=v; Path=/; HttpOnly; SameSite=Lax' }
					})
				)
			: CookieCarry.served(sub, new Response('{}'));
	};
	return { url, request: new Request(url), cookies, fetch } as unknown as RequestEvent;
}

async function visit(event: RequestEvent, answer: boolean): Promise<number> {
	CookieCarry.start(event);
	event.cookies.set('session', 'refreshed', { path: '/' });
	event.cookies.set('pref', 'dark', { path: '/', maxAge: 3600 });
	event.cookies.set('pref', 'light', { path: '/', maxAge: 3600 });
	await event.fetch('/api/login');
	await event.fetch('/api/list');
	let sent = 0;
	if (answer) {
		event.cookies.set('doc', '1', { path: '/doc.html' });
		const res = CookieCarry.send(event, new Response('ok'));
		sent = res.headers.getSetCookie().length;
		try {
			event.cookies.set('late', '1', { path: '/' });
		} catch {
			sent++;
		}
	}
	end_request_scope(request_scope(event.request));
	return sent;
}

bench(
	'cookie carry: twenty requests recorded, answered by Kit (no table)',
	async ({ events }) => {
		let n = 0;
		for (const e of events) n += await visit(e(), false);
		return n;
	},
	{
		setup: () => ({ events: Array.from({ length: 20 }, () => () => kit_event('/page')) }),
		scale: (_, k) => ({
			events: Array.from({ length: 20 * k }, () => () => kit_event('/page'))
		})
	}
);

bench(
	'cookie carry: twenty requests a route table answers from the hook',
	async ({ events }) => {
		let n = 0;
		for (const e of events) n += await visit(e(), true);
		return n;
	},
	{
		setup: () => ({ events: Array.from({ length: 20 }, () => () => kit_event('/doc.html')) }),
		scale: (_, k) => ({
			events: Array.from({ length: 20 * k }, () => () => kit_event('/doc.html'))
		})
	}
);
