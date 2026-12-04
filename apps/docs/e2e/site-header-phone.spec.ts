/**
 * The site header on a phone and a tablet: every control in it is on screen and has a name (docs app).
 *
 *   pnpm turbo run e2e --filter=docs
 *
 * REGRESSION: below 900px the header's right block (the links, the theme toggle and the phone menu
 * button) sized to its content, but it was a size container, and a size container has no content
 * size: the block shrank to its padding, and the menu button sat past the right edge of the screen,
 * out of reach. The search link also lost its only text on a phone, so it had no name.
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

test('on a phone the menu button is on screen and opens the site menu', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`${base}/releases`);
	const menu = page.getByRole('button', { name: 'Menu' });
	await expect(menu).toBeInViewport({ ratio: 1 });
	await menu.click();
	await expect(page.getByRole('navigation', { name: 'Site' })).toBeVisible();
});

test('on a phone the search link keeps its name', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`${base}/releases`);
	await expect(page.locator('.site-nav .og-search-trigger')).toHaveAccessibleName(/Search docs/);
});

test('on a tablet every header link is on screen', async ({ page }) => {
	await page.setViewportSize({ width: 820, height: 1000 });
	await page.goto(`${base}/releases`);
	for (const name of ['Docs', 'Releases', 'Tests', 'Playground'])
		await expect(
			page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name })
		).toBeInViewport({ ratio: 1 });
});
