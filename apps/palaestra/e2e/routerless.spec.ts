// AN APP WITH THE ROUTER OFF (apps/routerless, `ogygia({ router: false })`): the browser owns
// navigation, but a page's data still refreshes in place. A remote form's success and a direct
// `invalidateAll()` both run the soft refresh, which must apply the page it fetches to `page.data`
// whether or not the router is on (#2277).
//
// Self-contained: builds apps/routerless with ogygia's rules on, serves it, and submits in a browser.
//
//   pnpm exec playwright test routerless

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect, stamp_document, document_stamp } from '@ogygia/tooling/e2e';
import { build_app } from '@ogygia/tooling/e2e/build.ts';
import { spawn_server, port, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const app = path.join(repo, 'apps/routerless');
const PORT = port(3096);
const BASE = `http://localhost:${PORT}`;

let server: SpawnedServer | undefined;
let boot_error = '';

/** Every page error and console error the page makes. */
function watch(page: Page): string[] {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
	return errors;
}

/** Load the page, wait for its island, and return the tally the island reads from `page.data`. */
async function open(page: Page): Promise<number> {
	await page.goto(`${BASE}/`);
	await expect(page.locator('ogygia-region:has([data-tally])')).toHaveAttribute(
		'data-hydrated',
		/.*/
	);
	return Number(await page.locator('[data-tally]').textContent());
}

test.describe('the router off: a page refreshes its data in place', () => {
	test.beforeAll(async () => {
		test.setTimeout(10 * 60_000);
		build_app(app);
		try {
			server = await spawn_server({
				cmd: path.join(app, 'node_modules/.bin/vite'),
				args: ['preview', '--port', String(PORT), '--strictPort'],
				cwd: app,
				app: null,
				env: { ORIGIN: BASE },
				url: `${BASE}/`,
				timeout_ms: 30_000
			});
		} catch (e) {
			boot_error = String((e as Error)?.message || e);
		}
	});
	test.afterAll(() => server?.kill());

	test('a page carries no router meta, and says it is a csr=false page', async ({ request }) => {
		expect(server, boot_error).toBeDefined();
		const html = await (await request.get(`${BASE}/`)).text();
		expect(html).not.toContain('name="ogygia-router"');
		expect(html).toContain('<meta name="ogygia-csr" content="false">');
	});

	test('a document() page carries no router meta, and says it is a csr=false page', async ({
		request
	}) => {
		expect(server, boot_error).toBeDefined();
		const html = await (await request.get(`${BASE}/doc`)).text();
		expect(html).not.toContain('name="ogygia-router"');
		expect(html).toContain('<meta name="ogygia-csr" content="false">');
	});

	test('a refresh answered with a page that is not ogygia’s reloads the page whole', async ({
		page
	}) => {
		expect(server, boot_error).toBeDefined();
		const errors = watch(page);
		const before = await open(page);
		await stamp_document(page);
		await page.route(`${BASE}/`, (route) =>
			route.request().resourceType() === 'fetch'
				? route.fulfill({
						status: 200,
						contentType: 'text/html',
						body: '<!doctype html><title>a challenge</title><p>not the page</p>'
					})
				: route.continue()
		);

		const reloaded = page.waitForEvent('load');
		await page.locator('[data-invalidate-all]').click();
		await reloaded;

		await expect(page.locator('[data-tally]')).toHaveText(String(before));
		expect(await document_stamp(page), 'the page reloaded').toBeUndefined();
		expect(errors).toEqual([]);
	});

	test('a remote form that succeeds refreshes page.data without a reload', async ({ page }) => {
		expect(server, boot_error).toBeDefined();
		const errors = watch(page);
		const before = await open(page);
		const stamp = await stamp_document(page);

		await page.locator('[data-bump]').click();

		await expect(page.locator('[data-tally]')).toHaveText(String(before + 1));
		expect(await document_stamp(page), 'the page did not reload').toBe(stamp);
		expect(errors).toEqual([]);
	});

	test('invalidateAll() refreshes page.data without a reload', async ({ page }) => {
		expect(server, boot_error).toBeDefined();
		const errors = watch(page);
		const before = await open(page);
		const stamp = await stamp_document(page);

		const bumped = page.waitForResponse((r) => r.request().method() === 'POST');
		await page.locator('[data-bump-quietly]').click();
		await bumped;
		await expect(page.locator('[data-tally]')).toHaveText(String(before));

		await page.locator('[data-invalidate-all]').click();

		await expect(page.locator('[data-tally]')).toHaveText(String(before + 1));
		expect(await document_stamp(page), 'the page did not reload').toBe(stamp);
		expect(errors).toEqual([]);
	});

	test('a snippet that wakes inside an island and renders <svelte:head> ships the head record', async ({
		page
	}) => {
		expect(server, boot_error).toBeDefined();
		const errors = watch(page);
		const scripts: Promise<string>[] = [];
		page.on('response', (r) => {
			if (/javascript/.test(r.headers()['content-type'] ?? '')) scripts.push(r.text());
		});
		await page.goto(`${BASE}/head-children`);
		await expect(page.locator('ogygia-region:not([data-hydrated])')).toHaveCount(0);
		await page.locator('[data-child-btn]').click();
		await expect(page.locator('[data-child-btn]')).toHaveAttribute('data-clicked', '1');
		await page.waitForLoadState('networkidle');
		const code = (await Promise.all(scripts)).join('\n');
		expect(code, "the head record's code (head-copies.ts) is on the page").toContain(
			'childElementCount'
		);
		expect(errors).toEqual([]);
	});

	test('a waking snippet’s head takes the page copy’s place: one title, one meta (#2689)', async ({
		page
	}) => {
		expect(server, boot_error).toBeDefined();
		await page.goto(`${BASE}/head-children`);
		await expect(page.locator('ogygia-region:not([data-hydrated])')).toHaveCount(0);
		await expect(page.locator('head title')).toHaveCount(1);
		expect(await page.title()).toBe('Child head');
		await expect(page.locator('head meta[name="child-head"]')).toHaveCount(1);
	});
});
