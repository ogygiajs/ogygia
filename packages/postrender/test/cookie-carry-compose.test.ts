/**
 * Two wrappers sit on one request's `cookies.set`: core's cookie carry (ogygia's handle, first, so a
 * route table answering from the hook can send the request's cookies) and postrender's observer (a
 * plugin's, later, so a page that wrote a cookie is never stored). Each sees every write, a
 * `delete` included (Kit's `delete` calls `cookies.set`), and once a table's answer has left a
 * write is refused out loud. The event is a stand-in for Kit's, with its cookie calls.
 */
import { describe, expect, it } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { defineServer } from '@ogygia/core/plugin';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { CookieCarry } from '@ogygia/core/internal/server';
import { observe_event } from '../src/observe.ts';

type Opts = { path: string; maxAge?: number };

function kit_event(): RequestEvent {
	const jar = new Map<string, string>();
	const cookies = {
		get: (name: string) => jar.get(name),
		getAll: () => [...jar].map(([name, value]) => ({ name, value })),
		set(name: string, value: string, _opts: Opts) {
			jar.set(name, value);
		},
		delete(name: string, opts: Opts) {
			cookies.set(name, '', { ...opts, maxAge: 0 });
		},
		serialize: (name: string, value: string, opts: Opts) =>
			`${name}=${value}; Path=${opts.path}${opts.maxAge === undefined ? '' : `; Max-Age=${opts.maxAge}`}`
	};
	return {
		url: new URL('http://x/page'),
		request: new Request('http://x/page'),
		cookies,
		locals: {},
		fetch
	} as unknown as RequestEvent;
}

const observer = startPlugin(defineServer({}), { name: 'compose-test' });

describe('the cookie carry and postrender’s observer on one request', () => {
	it('both see a write and a delete, the answer carries both, and a later write is refused', () => {
		const event = kit_event();
		CookieCarry.start(event);
		const obs = observe_event({
			event,
			facts: observer.app.facts(event.request),
			app: observer.app as never
		});
		event.cookies.set('theme', 'dark', { path: '/' });
		event.cookies.delete('old', { path: '/' });
		expect(obs.wrote_cookie).toBe(true);
		const res = CookieCarry.send(event, new Response('ok'));
		expect(res.headers.getSetCookie()).toEqual(['theme=dark; Path=/', 'old=; Path=/; Max-Age=0']);
		expect(() => event.cookies.set('late', '1', { path: '/' })).toThrow(/cookie_after_answer/);
	});

	it('the observer sees a delete alone, and the carry sends it expired', () => {
		const event = kit_event();
		CookieCarry.start(event);
		const obs = observe_event({
			event,
			facts: observer.app.facts(event.request),
			app: observer.app as never
		});
		event.cookies.delete('old', { path: '/' });
		expect(obs.wrote_cookie).toBe(true);
		const res = CookieCarry.send(event, new Response('ok'));
		expect(res.headers.getSetCookie()).toEqual(['old=; Path=/; Max-Age=0']);
	});
});
