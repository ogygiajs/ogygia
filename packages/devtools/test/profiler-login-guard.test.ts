// THE PROFILER'S LOGIN in production: a secret long enough to guess at no rate, a bounded number of
// wrong keys per address, and a session cookie that is a random id the server signed (not a value
// derived from the secret): it expires, logout ends it, and a changed one is refused.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { profiler } from '../src/profiler/index.ts';

const dev_switch = vi.hoisted(() => ({ dev: true }));
vi.mock('../src/profiler/env.ts', () => ({ detect_dev: () => dev_switch.dev }));

const SECRET = 'a-profiler-secret-of-32-bytes-ok';
const COOKIE_PAIR_RE = /^og_profiler=([^;]*)/;

function event(
	path: string,
	o: { cookie?: string; ip?: string; init?: RequestInit } = {}
): RequestEvent {
	const url = new URL(`http://localhost${path}`);
	const headers = new Headers(o.init?.headers);
	if (o.cookie) headers.set('cookie', o.cookie);
	const jar = Object.fromEntries(
		(o.cookie ?? '')
			.split('; ')
			.filter(Boolean)
			.map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)])
	);
	return {
		url,
		request: new Request(url, { ...o.init, headers }),
		route: { id: null },
		getClientAddress: () => o.ip ?? '203.0.113.1',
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

function prod(options: Parameters<typeof profiler>[0] = {}) {
	dev_switch.dev = false;
	const handle = profiler({ secret: SECRET, ...options });
	const run = (e: RequestEvent) => handle({ event: e, resolve: async () => new Response('app') });
	const login = (key: string, ip?: string, cookie?: string) =>
		run(
			event('/__profiler/login', {
				ip,
				cookie,
				init: { method: 'POST', body: JSON.stringify({ key, next: '/__profiler' }) }
			})
		);
	const token_of = (res: Response) =>
		COOKIE_PAIR_RE.exec(res.headers.getSetCookie().find((c) => c.startsWith('og_profiler='))!)![1];
	/** a page behind the login: 200 when the session counts, a redirect to the login otherwise */
	const page = (token: string) =>
		run(event('/__profiler/run?p=/x&runs=1', { cookie: `og_profiler=${token}` }));
	/** A browser that logs in and keeps browsing the profiler: every cookie the profiler sets it
	 *  keeps, until it holds a trusted-device cookie (its full Set-Cookie line, or null). */
	const trusted_device = async (ip?: string): Promise<string | null> => {
		const jar = new Map<string, string>();
		const keep = (res: Response) => {
			for (const line of res.headers.getSetCookie()) {
				const pair = line.slice(0, line.indexOf(';'));
				jar.set(pair.slice(0, pair.indexOf('=')), line);
			}
		};
		keep(await login(SECRET, ip));
		for (let i = 0; i < 4 && !jar.has(DEVICE_COOKIE); i++) {
			const cookie = [...jar.values()].map((l) => l.slice(0, l.indexOf(';'))).join('; ');
			keep(await run(event('/__profiler/status.json', { ip, cookie })));
		}
		return jar.get(DEVICE_COOKIE) ?? null;
	};
	return { handle, run, login, token_of, page, trusted_device };
}

const DEVICE_COOKIE = 'og_profiler_device';
/** the `name=value` pair of a Set-Cookie line */
const pair_of = (line: string) => line.slice(0, line.indexOf(';'));

afterEach(() => {
	dev_switch.dev = true;
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('profiler login: the secret', () => {
	it('a production secret shorter than 16 bytes opens nothing, and says why', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const { login, run } = prod({ secret: 'short-key' });
		expect((await login('short-key')).headers.getSetCookie()).toEqual([]);
		// (the request goes on to the app: the profiler's own page never answers)
		const status = await run(
			event('/__profiler/status.json', { init: { headers: { 'x-profiler-key': 'short-key' } } })
		);
		expect(await status.text()).not.toContain('"recording"');
		expect(error.mock.calls.map((c) => String(c[0])).join('\n')).toContain(
			'devtools_profiler_secret_short'
		);
	});
});

describe('profiler login: wrong keys per address', () => {
	it('after ten wrong keys an address is refused, even with the right key; another address is not', async () => {
		const { login } = prod();
		for (let i = 0; i < 10; i++) {
			const wrong = await login(`wrong-${i}`);
			expect(wrong.status).toBe(401);
			expect(await wrong.json()).toEqual({ ok: false });
		}
		const refused = await login(SECRET);
		expect(refused.status).toBe(429);
		expect(await refused.json()).toEqual({ ok: false });
		expect(refused.headers.getSetCookie()).toEqual([]);
		expect((await login(SECRET, '198.51.100.7')).status).toBe(200);
	});

	it('the right key spends nothing: a user who logs in often is never refused', async () => {
		const { login } = prod();
		for (let i = 0; i < 30; i++) expect((await login(SECRET)).status).toBe(200);
	});

	it('the x-profiler-key header shares the count', async () => {
		const { run, login } = prod();
		for (let i = 0; i < 10; i++)
			await run(
				event('/__profiler/status.json', { init: { headers: { 'x-profiler-key': `nope${i}` } } })
			);
		expect((await login(SECRET)).status).toBe(429);
	});
});

describe('profiler login: a trusted device keeps its own count', () => {
	const burn = async (login: ReturnType<typeof prod>['login']) => {
		for (let i = 0; i < 10; i++) await login(`stranger-${i}`);
		expect((await login(SECRET)).status).toBe(429);
	};

	it('a browser that logged in before gets in with the right key after a stranger spent its address', async () => {
		const { login, trusted_device } = prod();
		const device = await trusted_device();
		expect(device).not.toBeNull();
		await burn(login);
		const res = await login(SECRET, undefined, pair_of(device!));
		expect(res.status).toBe(200);
		expect(res.headers.getSetCookie().some((c) => c.startsWith('og_profiler='))).toBe(true);
	});

	it('the device cookie is HttpOnly, SameSite=Strict, under the profiler path, and long lived', async () => {
		const { trusted_device } = prod();
		const line = (await trusted_device())!;
		expect(line).toContain('HttpOnly');
		expect(line).toContain('SameSite=Strict');
		expect(line).toContain('Path=/__profiler;');
		expect(Number(/Max-Age=(\d+)/.exec(line)![1])).toBeGreaterThan(30 * 24 * 60 * 60);
	});

	it('a device that spends its own ten wrong keys is refused, and the address is not charged', async () => {
		const { login, trusted_device } = prod();
		const device = pair_of((await trusted_device())!);
		for (let i = 0; i < 10; i++)
			expect((await login(`wrong-${i}`, undefined, device)).status).toBe(401);
		expect((await login(SECRET, undefined, device)).status).toBe(429);
		expect((await login(SECRET)).status).toBe(200);
	});

	it('a forged, changed, expired or old-secret device cookie counts on the address', async () => {
		const a = prod();
		const real = pair_of((await a.trusted_device())!);
		const value = real.slice(real.indexOf('=') + 1);
		const parts = value.split('.');
		const changed = [...parts];
		changed[3] = changed[3]!.slice(0, -1) + (changed[3]!.endsWith('0') ? '1' : '0');
		const forged = [
			`${DEVICE_COOKIE}=d1.${'A'.repeat(24)}.${Date.now() + 60_000}.${'0'.repeat(64)}`,
			`${DEVICE_COOKIE}=${changed.join('.')}`,
			`${DEVICE_COOKIE}=garbage`
		];
		await burn(a.login);
		for (const cookie of forged)
			expect((await a.login(SECRET, undefined, cookie)).status).toBe(429);

		const rotated = prod({ secret: `${SECRET}-rotated` });
		await burn(rotated.login);
		expect((await rotated.login(`${SECRET}-rotated`, undefined, real)).status).toBe(429);
	});

	it('a device cookie past its lifetime counts on the address', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const { login, trusted_device } = prod();
		const device = pair_of((await trusted_device())!);
		vi.setSystemTime(Date.now() + 400 * 24 * 60 * 60 * 1000);
		await burn(login);
		expect((await login(SECRET, undefined, device)).status).toBe(429);
	});

	it('a device cookie set by an instance whose clock runs a few minutes ahead still counts', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const { login, trusted_device } = prod();
		const device = pair_of((await trusted_device())!);
		vi.setSystemTime(Date.now() - 2 * 60 * 1000);
		await burn(login);
		expect((await login(SECRET, undefined, device)).status).toBe(200);
	});

	it('only the first four device cookies a request carries are checked', async () => {
		const { login, trusted_device } = prod();
		const device = pair_of((await trusted_device())!);
		const junk = (i: number) => `${DEVICE_COOKIE}=junk-${i}`;
		await burn(login);
		const five_first = [junk(1), junk(2), junk(3), junk(4), device, junk(5)].join('; ');
		expect((await login(SECRET, undefined, five_first)).status).toBe(429);
		const three_first = [junk(1), junk(2), device, junk(5)].join('; ');
		expect((await login(SECRET, undefined, three_first)).status).toBe(200);
	});
});

describe('profiler login: the session', () => {
	it('each login is a new random session, not a value the secret alone decides', async () => {
		const { login, token_of, page } = prod();
		const a = token_of(await login(SECRET));
		const b = token_of(await login(SECRET));
		expect(a).not.toBe(b);
		const { createHash } = await import('node:crypto');
		const old = createHash('sha256').update(`og-profiler:${SECRET}`).digest('hex');
		expect(a).not.toContain(old);
		expect((await page(old)).headers.get('location')).toMatch(/\/login/);
		expect((await page(a)).status).toBe(200);
		expect((await page(b)).status).toBe(200);
	});

	it('a session ends after its lifetime', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const { login, token_of, page } = prod();
		const token = token_of(await login(SECRET));
		expect((await page(token)).status).toBe(200);
		vi.setSystemTime(Date.now() + 13 * 60 * 60 * 1000);
		expect((await page(token)).headers.get('location')).toMatch(/\/login/);
	});

	it('logout ends the session it carried; another session stays', async () => {
		const { login, token_of, page, run } = prod();
		const mine = token_of(await login(SECRET));
		const other = token_of(await login(SECRET));
		await run(
			event('/__profiler/logout', { cookie: `og_profiler=${mine}`, init: { method: 'POST' } })
		);
		expect((await page(mine)).headers.get('location')).toMatch(/\/login/);
		expect((await page(other)).status).toBe(200);
	});

	it('a session with any part changed is refused', async () => {
		const { login, token_of, page } = prod();
		const token = token_of(await login(SECRET));
		const parts = token.split('.');
		for (let i = 0; i < parts.length; i++) {
			const changed = [...parts];
			changed[i] = changed[i]!.slice(0, -1) + (changed[i]!.endsWith('0') ? '1' : '0');
			expect((await page(changed.join('.'))).headers.get('location')).toMatch(/\/login/);
		}
		// (a far expiry is no help: it is signed)
		const far = [...parts];
		far[2] = String(Number.MAX_SAFE_INTEGER);
		expect((await page(far.join('.'))).headers.get('location')).toMatch(/\/login/);
	});

	it('a session signed under another secret is refused', async () => {
		const a = prod();
		const token = a.token_of(await a.login(SECRET));
		const b = prod({ secret: `${SECRET}-rotated` });
		expect((await b.page(token)).headers.get('location')).toMatch(/\/login/);
	});
});

// After the login the browser goes to `next` with a GET. A state change is a POST only (#1168), so
// an expired session's POST is sent back to the dashboard, never to a GET of its own route (a 405).
describe('profiler login: where it goes after', () => {
	it('a POST without a session goes to the login with the dashboard as next, a GET keeps its page', async () => {
		const { run } = prod();
		for (const path of ['/__profiler/reset', '/__profiler/replay/r1', '/__profiler/page?p=/x']) {
			const res = await run(event(path, { init: { method: 'POST' } }));
			expect(res.headers.get('location'), path).toBe('/__profiler/login?next=%2F__profiler');
		}
		const page = await run(event('/__profiler/run?p=/x&runs=1'));
		expect(page.headers.get('location')).toMatch(
			/^\/__profiler\/login\?next=%2F__profiler%2Frun%3F/
		);
	});

	it('a key put in the address is not carried into the login page address', async () => {
		const { run } = prod();
		const res = await run(event(`/__profiler/run?p=/x&key=${SECRET}`));
		const location = res.headers.get('location')!;
		expect(location).toMatch(/^\/__profiler\/login\?next=/);
		expect(location).not.toContain('key');
		const next = new URL(location, 'http://localhost').searchParams.get('next')!;
		expect(new URL(next, 'http://localhost').searchParams.get('p')).toBe('/x');
	});
});
