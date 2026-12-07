/**
 * The site chrome on a phone and a tablet: every page has the same bottom bar and full menu, and every
 * header control on a tablet is on screen (docs app).
 *
 *   pnpm turbo run e2e --filter=docs
 *
 * REGRESSION: below 900px the header's right block (the links, the theme toggle and the phone menu
 * button) sized to its content, but it was a size container, and a size container has no content
 * size: the block shrank to its padding, and the menu button sat past the right edge of the screen,
 * out of reach. On a phone the homepage had its own small link menu while the docs had the full one.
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

for (const path of ['/', '/releases', '/tests']) {
	test(`on a phone ${path} has the one bottom bar, and its menu lists the site, with docs leading on to the docs nav`, async ({
		page
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(`${base}${path}`);
		await expect(page.locator('.site-nav')).toBeHidden();
		const bar = page.getByRole('navigation', { name: 'Site' });
		await expect(bar.getByRole('button', { name: 'Search' })).toBeInViewport({ ratio: 1 });
		const menu = bar.getByRole('button', { name: 'Open menu' });
		await expect(menu).toBeInViewport({ ratio: 1 });
		await menu.click();
		const sheet = page.getByRole('dialog', { name: 'Navigation' });
		const list = sheet.getByRole('navigation', { name: 'Primary' });
		for (const name of ['releases', 'tests', 'playground', 'github'])
			await expect(list.getByRole('link', { name, exact: true })).toBeVisible();
		await list.getByRole('button', { name: 'docs' }).click();
		await expect(sheet.getByRole('link', { name: 'Introduction' })).toBeVisible();
		await expect(sheet.locator('.og-sheet-back')).toBeVisible();
	});
}

test('on a phone a docs page opens its menu on the docs nav, with the way back to the site list', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`${base}/docs/start/overview`);
	await page
		.getByRole('navigation', { name: 'Site' })
		.getByRole('button', { name: 'Open menu' })
		.click();
	const sheet = page.getByRole('dialog', { name: 'Navigation' });
	await expect(sheet.getByRole('link', { name: 'Introduction' })).toBeVisible();
	await sheet.locator('.og-sheet-back').click();
	await expect(
		sheet
			.getByRole('navigation', { name: 'Primary' })
			.getByRole('link', { name: 'releases', exact: true })
	).toBeVisible();
});

test('on a phone with reduced motion, the menu opens and moves between its levels at once', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`${base}/`);
	await page
		.getByRole('navigation', { name: 'Site' })
		.getByRole('button', { name: 'Open menu' })
		.click();
	const sheet = page.locator('.og-sheet');
	const track = sheet.locator('.og-sheet-track');
	await expect(track).toBeVisible();
	// every motion in the sheet takes no time: its own opening, the strip's slide and its height
	const longest = () =>
		page.evaluate(() => {
			const ms = (list: string) =>
				Math.max(
					...list.split(',').map((d) => parseFloat(d) * (d.trim().endsWith('ms') ? 1 : 1000))
				);
			const sheet = document.querySelector('.og-sheet')!;
			const track = document.querySelector('.og-sheet-track')!;
			return Math.max(
				ms(getComputedStyle(sheet).animationDuration),
				ms(getComputedStyle(track).transitionDuration)
			);
		});
	expect(await longest()).toBeLessThanOrEqual(0.01);
	await sheet.locator('.og-sheet-into').click();
	expect(
		await track.evaluate((t) =>
			t.getAnimations().every((a) => (a.effect?.getTiming().duration as number) <= 0.01)
		)
	).toBe(true);
	await expect(sheet.locator('.og-sheet-back')).toBeVisible();
});

test('on a tablet every header link is on screen', async ({ page }) => {
	await page.setViewportSize({ width: 820, height: 1000 });
	await page.goto(`${base}/releases`);
	for (const name of ['Docs', 'Releases', 'Tests', 'Playground'])
		await expect(
			page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name })
		).toBeInViewport({ ratio: 1 });
});
