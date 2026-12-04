/**
 * The header's theme toggle flips between light and dark only (docs app). A choice that differs
 * from the device's color scheme is kept; flipping back to the device's scheme forgets it, and the
 * page follows the device from then on.
 *
 *   pnpm turbo run e2e --filter=docs
 *
 * Self-booting: the docs app's `vite dev` comes up in `beforeAll` and is torn down after.
 */
import { test, expect, REPO as root } from '@ogygia/tooling/e2e';
import { port, spawn_server, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';
import type { Page } from '@playwright/test';

const PORT = port(5174);
const base = `http://127.0.0.1:${PORT}`;
const TOGGLE = '.site-nav ogygia-region[data-hydrated] .og-theme-toggle';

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
		url: `${base}/docs/start/overview`,
		timeout_ms: 180_000
	});
});
test.afterAll(() => srv?.kill());

const forced = (page: Page) =>
	page.evaluate(() => document.documentElement.getAttribute('data-theme'));
const stored = (page: Page) => page.evaluate(() => localStorage.getItem('og-theme'));

for (const path of ['/docs/start/overview', '/']) {
	test(`on ${path}, flipping to the theme the device does not use is kept across a reload`, async ({
		page
	}) => {
		test.setTimeout(2 * 60_000);
		await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
		await page.goto(`${base}${path}`);
		const toggle = page.locator(TOGGLE);
		await expect(toggle).toHaveAttribute('aria-pressed', 'false', { timeout: 60_000 });
		await toggle.click();
		expect([await forced(page), await stored(page)]).toEqual(['dark', 'dark']);
		await expect(toggle).toHaveAttribute('aria-pressed', 'true');
		await page.reload();
		expect(await forced(page)).toBe('dark');
		await expect(page.locator(TOGGLE)).toHaveAttribute('aria-pressed', 'true', {
			timeout: 60_000
		});
	});
}

test('flipping back to the device theme forgets the choice and then follows the device', async ({
	page
}) => {
	test.setTimeout(2 * 60_000);
	await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
	await page.goto(`${base}/docs/start/overview`);
	const toggle = page.locator(TOGGLE);
	await expect(toggle).toHaveAttribute('aria-pressed', 'true', { timeout: 60_000 });
	await toggle.click();
	expect([await forced(page), await stored(page)]).toEqual(['light', 'light']);
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	await toggle.click();
	expect([await forced(page), await stored(page)]).toEqual([null, null]);
	await expect(toggle).toHaveAttribute('aria-pressed', 'true');
	await page.emulateMedia({ colorScheme: 'light' });
	await expect(toggle).toHaveAttribute('aria-pressed', 'false');
	expect(await forced(page)).toBe(null);
	await page.reload();
	await expect(page.locator(TOGGLE)).toHaveAttribute('aria-pressed', 'false', {
		timeout: 60_000
	});
	expect([await forced(page), await stored(page)]).toEqual([null, null]);
});

test('the theme switch cross-fades the page as one picture, with no named parts', async ({
	page
}) => {
	test.setTimeout(2 * 60_000);
	await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' });
	await page.goto(`${base}/docs/start/overview`);
	await expect(page.locator(TOGGLE)).toHaveCount(1, { timeout: 60_000 });
	test.skip(
		!(await page.evaluate(() => 'startViewTransition' in document)),
		'no View Transitions in this engine'
	);
	await page.locator('.og-cside').evaluate((el) => (el.scrollTop = 133));
	const named = await page.locator(TOGGLE).evaluate((button) => {
		(button as HTMLButtonElement).click();
		const names: string[] = [];
		for (const el of document.querySelectorAll('*')) {
			const name = getComputedStyle(el).viewTransitionName;
			if (name && name !== 'none' && el !== document.documentElement) names.push(name);
		}
		return names;
	});
	expect(named).toEqual([]);
});
