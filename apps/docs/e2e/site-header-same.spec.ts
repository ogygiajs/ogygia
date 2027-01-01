/**
 * The site header on a desktop is one header: the same blocks at the same widths on the homepage,
 * a docs page and the test report, with a search box no wider than its cap (docs app).
 *
 *   pnpm turbo run e2e --filter=docs
 *
 * REGRESSION: the header's last block took the page's right column, so it was wider on a docs page
 * with code examples than on the homepage, and the search box's width cap sat on the region element
 * around it, which draws no box, so the box ran the whole middle block on a wide screen.
 *
 * Self-booting: the docs app's `vite dev` comes up in `beforeAll` and is torn down after.
 */
import type { Page } from '@playwright/test';
import { test, expect, sleep, REPO as root } from '@ogygia/tooling/e2e';
import { port, spawn_server, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';

const PORT = port(5174);
const base = `http://127.0.0.1:${PORT}`;

let srv: SpawnedServer | undefined;

test.beforeAll(async () => {
	test.setTimeout(5 * 60_000);
	srv = await spawn_server({
		cmd: 'pnpm',
		args: [
			'--filter',
			'docs',
			'exec',
			'vite',
			'dev',
			'--port',
			String(PORT),
			'--strictPort',
			'--host',
			'127.0.0.1'
		],
		cwd: root,
		app: `${root}/apps/docs`,
		url: `${base}/`,
		timeout_ms: 180_000
	});
});
test.afterAll(() => srv?.kill());

const pages = ['/', '/docs/start/overview', '/tests'];

/** Opens `path`, waits until the header is settled, and reads it: its block widths, as one string.
 *  The search's cap and the GitHub link are asserted on the way. */
async function header_shape(
	page: Page,
	path: string,
	goto_options?: Parameters<Page['goto']>[1]
): Promise<string> {
	await page.goto(`${base}${path}`, goto_options);
	// @why the header's regions waking is the proof the page is not about to reload itself: the dev runtime reloads a tab whose islands failed to import, and that reload aborts the next goto (test: apps/docs/e2e/site-header-same.spec.ts › a page that reloads itself after it loads (the dev stale-dependency reload) does not break the next page)
	await expect(
		page.locator('.site-nav ogygia-region:not([data-hydrated])'),
		`the header's regions on ${path} are awake`
	).toHaveCount(0);
	await expect(
		page.locator('.site-nav ogygia-region[data-hydrated] .og-theme-toggle')
	).toBeVisible();
	// @why the links' width is the web font's: its fallback is 7 px narrower, and the font can land after the load event (test: apps/docs/e2e/site-header-same.spec.ts › its web fonts arriving after the page has loaded do not change what is read)
	await page.evaluate(async () => {
		for (const el of document.querySelectorAll('.site-nav a, .site-nav .site-brand-word')) {
			const css = getComputedStyle(el);
			await document.fonts.load(
				`${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`,
				el.textContent ?? ''
			);
		}
		await document.fonts.ready;
	});
	const cells = await page
		.locator('.site-nav .site-cell')
		.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
	const search = await page
		.locator('.site-nav .og-search-trigger')
		.evaluate((e) => e.getBoundingClientRect().width);
	expect(search, `the search on ${path}`).toBeLessThanOrEqual(26 * 16);
	await expect(
		page.locator('.site-nav').getByRole('link', { name: 'GitHub repository' }),
		`GitHub on ${path}`
	).toBeVisible();
	return cells.join(' | ');
}

for (const width of [1440, 2000]) {
	test(`at ${width}px the header is the same on every page, and its search is at most 26rem`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const shapes: string[] = [];
		for (const path of pages) shapes.push(await header_shape(page, path));
		expect(new Set(shapes).size, `block widths per page: ${shapes.join(' / ')}`).toBe(1);
	});
}

test('a page that reloads itself after it loads (the dev stale-dependency reload) does not break the next page', async ({
	page,
	browserName
}) => {
	test.skip(
		browserName === 'webkit',
		'WebKit keeps the islands failed after this reload, so the page never wakes (not yet understood; Firefox is where #2909 aborts)'
	);
	await page.setViewportSize({ width: 1440, height: 900 });
	const home = await header_shape(page, '/');
	let failed = 0;
	let stale = true;
	let release!: () => void;
	const held = new Promise<void>((r) => (release = r));
	await page.route(/\/@id\/ogygia:region\/entry\//, async (route) => {
		if (route.request().resourceType() === 'fetch') {
			await held;
			stale = false;
			return route.continue();
		}
		if (!stale) return route.continue();
		failed++;
		return route.fulfill({ status: 404, body: '' });
	});
	const next_started = new Promise<void>((r) =>
		page.on('request', (q) => {
			if (q.resourceType() === 'document' && new URL(q.url()).pathname === '/tests') r();
		})
	);
	void Promise.race([next_started, sleep(1500)]).then(() => sleep(20).then(release));
	const shapes = [await header_shape(page, '/docs/start/overview')];
	shapes.push(await header_shape(page, '/tests'));
	expect(failed, 'the islands were made to fail').toBeGreaterThan(0);
	expect(shapes, 'the header on both pages').toEqual([home, home]);
});

test('its web fonts arriving after the page has loaded do not change what is read', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const home = await header_shape(page, '/');
	await page.route(/\.woff2/, async (route) => {
		await sleep(1500);
		return route.continue();
	});
	expect(await header_shape(page, '/tests', { waitUntil: 'commit' })).toBe(home);
});
