// A router served from the hook (`sequence(ogygia.handle(), app.handle)`) builds its answers outside
// Kit's `resolve`, so whatever Kit adds there (cookies set during the request) must come from the
// router itself (#2292). And a table-wide guard that turns a visitor away stops the request before
// any load it guards starts (#2294). Tables: e2e/app/src/lib/hk/tables.ts.
import { test, expect } from '@playwright/test';

const cookies_of = (res: { headersArray(): { name: string; value: string }[] }) =>
	res
		.headersArray()
		.filter((h) => h.name.toLowerCase() === 'set-cookie')
		.map((h) => h.value);

test.describe('a router served from the hook', () => {
	test('a cookie a load sets reaches the browser', async ({ request }) => {
		const res = await request.get('/hk/set', { maxRedirects: 0 });
		expect(res.status()).toBe(200);
		expect(cookies_of(res).join('\n')).toMatch(/^hk-session=from-load;.*Path=\//m);
	});

	test('a cookie a hook between ogygia’s handle and the table set reaches the browser', async ({
		request
	}) => {
		const res = await request.get('/hk/early', { maxRedirects: 0 });
		expect(res.status()).toBe(200);
		expect(cookies_of(res).join('\n')).toMatch(/^hk-early=from-hook;/m);
	});

	test('a cookie a same-origin sub-request on fetch set reaches the browser once', async ({
		request
	}) => {
		const res = await request.get('/hk/sub', { maxRedirects: 0 });
		expect(res.status()).toBe(200);
		const sub = cookies_of(res).filter((c) => c.startsWith('hk-sub='));
		expect(sub).toHaveLength(1);
		expect(sub[0]).toMatch(/^hk-sub=v;.*Path=\//);
	});

	test('a cookie the fetch hook answered itself (a proxy, a third party) never reaches the browser, as with Kit', async ({
		request
	}) => {
		for (const path of ['/hk/proxy', '/hk/cross']) {
			const res = await request.get(path, { maxRedirects: 0 });
			expect(res.status()).toBe(200);
			expect(cookies_of(res).filter((c) => c.startsWith('hk-backend='))).toEqual([]);
		}
	});

	test('a cookie from an outside URL the fetch hook routes into the app reaches the browser once', async ({
		request
	}) => {
		const res = await request.get('/hk/outside', { maxRedirects: 0 });
		expect(res.status()).toBe(200);
		expect(cookies_of(res).filter((c) => c.startsWith('hk-sub='))).toHaveLength(1);
	});

	test('the cookie ogygia’s devtools switch sets reaches the browser', async ({ request }) => {
		const res = await request.get('/hk/set?og-devtools=on', { maxRedirects: 0 });
		expect(cookies_of(res).join('\n')).toMatch(/^og_devtools=on;/m);
		expect(cookies_of(res).join('\n')).toMatch(/^hk-session=from-load;/m);
	});

	test('a cookie a load deletes is expired in the browser', async ({ request }) => {
		const res = await request.get('/hk/drop', {
			maxRedirects: 0,
			headers: { cookie: 'hk-session=old' }
		});
		expect(cookies_of(res).join('\n')).toMatch(/^hk-session=;.*Max-Age=0/m);
	});

	test('a cookie an action sets before it redirects reaches the browser with the redirect', async ({
		request,
		baseURL
	}) => {
		const res = await request.post('/hk/login', {
			maxRedirects: 0,
			form: { who: 'ada' },
			headers: { origin: new URL(baseURL!).origin }
		});
		expect(res.status()).toBe(303);
		expect(res.headers()['location']).toBe('/hk/set');
		expect(cookies_of(res).join('\n')).toMatch(/^hk-session=from-action;/m);
	});

	test('anonymousVisitor() gives a logged-out visitor one id that sticks across requests', async ({
		page
	}) => {
		await page.goto('/hk/who');
		const first = await page.locator('[data-hk]').textContent();
		expect(first).not.toBe('nobody');
		const jar = await page.context().cookies();
		expect(jar.find((c) => c.name === 'og-vid')?.value).toBe(first);
		await page.goto('/hk/who');
		await expect(page.locator('[data-hk]')).toHaveText(first!);
	});
});

test.describe('a table-wide guard that turns a visitor away', () => {
	test('starts no load it guards, and its error page carries none of their data', async ({
		request
	}) => {
		const before = await (await request.get('/hk/ran')).json();
		const res = await request.get('/guard/', { headers: { accept: 'text/html' } });
		const html = await res.text();
		expect(res.status()).toBe(401);
		expect(html).toContain('401 Sign in first');
		expect(html).not.toContain('LAYOUT-SECRET');
		expect(html).not.toContain('PAGE-SECRET');
		expect(await (await request.get('/hk/ran')).json()).toEqual(before);
	});

	test('lets a visitor it passes through to the page, every load run', async ({ request }) => {
		const before = await (await request.get('/hk/ran')).json();
		const res = await request.get('/guard/?in', { headers: { accept: 'text/html' } });
		expect(res.status()).toBe(200);
		expect(await res.text()).toContain('data-guard-shell');
		expect(await (await request.get('/hk/ran')).json()).toEqual({
			layout: before.layout + 1,
			page: before.page + 1
		});
	});
});
