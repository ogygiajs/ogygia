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
import { test, expect, REPO as root } from '@ogygia/tooling/e2e';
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

for (const width of [1440, 2000]) {
	test(`at ${width}px the header is the same on every page, and its search is at most 26rem`, async ({
		page
	}) => {
		await page.setViewportSize({ width, height: 900 });
		const shapes: string[] = [];
		for (const path of pages) {
			await page.goto(`${base}${path}`);
			const cells = await page
				.locator('.site-nav .site-cell')
				.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
			shapes.push(`${cells.join(' | ')}`);
			const search = await page
				.locator('.site-nav .og-search-trigger')
				.evaluate((e) => e.getBoundingClientRect().width);
			expect(search, `the search on ${path}`).toBeLessThanOrEqual(26 * 16);
			await expect(
				page.locator('.site-nav').getByRole('link', { name: 'GitHub repository' }),
				`GitHub on ${path}`
			).toBeVisible();
		}
		expect(new Set(shapes).size, `block widths per page: ${shapes.join(' / ')}`).toBe(1);
	});
}
