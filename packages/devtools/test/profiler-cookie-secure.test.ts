// THE PROFILER'S COOKIES ARE `Secure` the way Kit's are (#2698): always, unless the server is a dev
// server or the request is plain http to this machine. Behind a proxy that ends TLS, the request
// the app sees is `http:` though the visitor is on https, and the cookies still go out `Secure`.
import { afterEach, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { profiler } from '../src/profiler/index.ts';

const dev_switch = vi.hoisted(() => ({ dev: false }));
vi.mock('../src/profiler/env.ts', () => ({ detect_dev: () => dev_switch.dev }));

const SECRET = 'a-profiler-secret-of-32-bytes-ok';

afterEach(() => {
	dev_switch.dev = false;
});

function event(href: string, cookie = '', init: RequestInit = {}): RequestEvent {
	const url = new URL(href);
	const headers = new Headers(init.headers);
	if (cookie) headers.set('cookie', cookie);
	const jar = Object.fromEntries(
		cookie
			.split('; ')
			.filter(Boolean)
			.map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)])
	);
	return {
		url,
		request: new Request(url, { ...init, headers }),
		route: { id: null },
		getClientAddress: () => '203.0.113.1',
		cookies: {
			get: (k: string) => jar[k],
			set() {},
			delete() {},
			getAll: () => [],
			serialize: () => ''
		},
		fetch: async () => new Response('ok')
	} as unknown as RequestEvent;
}

/** Every Set-Cookie line the profiler sends a browser that logs in at `origin` and browses it
 *  until it is a trusted device. */
async function cookies_at(origin: string): Promise<string[]> {
	const handle = profiler({ secret: SECRET });
	const run = (e: RequestEvent) => handle({ event: e, resolve: async () => new Response('app') });
	const lines: string[] = [];
	const jar = new Map<string, string>();
	const keep = (res: Response) => {
		for (const line of res.headers.getSetCookie()) {
			lines.push(line);
			const pair = line.slice(0, line.indexOf(';'));
			jar.set(pair.slice(0, pair.indexOf('=')), pair);
		}
	};
	keep(
		await run(
			event(`${origin}/__profiler/login`, '', {
				method: 'POST',
				body: JSON.stringify({ key: SECRET, next: '/__profiler' })
			})
		)
	);
	for (let i = 0; i < 4 && !jar.has('og_profiler_device'); i++)
		keep(await run(event(`${origin}/__profiler/status.json`, [...jar.values()].join('; '))));
	return lines;
}

const names = (lines: string[]) => [...new Set(lines.map((l) => l.slice(0, l.indexOf('='))))];

it('behind a proxy that ends TLS (the app sees http://example.com), every profiler cookie is Secure', async () => {
	const lines = await cookies_at('http://example.com');
	expect(names(lines)).toEqual(
		expect.arrayContaining(['og_profiler', 'og_profiler_beacon', 'og_profiler_device'])
	);
	for (const line of lines) expect(line).toMatch(/; Secure(;|$)/);
});

it('on https every profiler cookie is Secure', async () => {
	for (const line of await cookies_at('https://example.com')) expect(line).toMatch(/; Secure(;|$)/);
});

it('plain http to this machine, or any dev server, gets them without Secure, so a browser keeps them', async () => {
	for (const line of await cookies_at('http://localhost:4173'))
		expect(line).not.toContain('Secure');
	for (const line of await cookies_at('http://127.0.0.1:4173'))
		expect(line).not.toContain('Secure');
	dev_switch.dev = true;
	for (const line of await cookies_at('http://192.168.1.5:5173'))
		expect(line).not.toContain('Secure');
});
