// The sample app in a real browser: flags read in a load, a server island and the router.
import { test, expect } from '@playwright/test';

/** A built app sets `og-vid` and `og-exp` with `Secure`, and WebKit keeps no `Secure` cookie from
 *  http://localhost: a test that needs the browser to send one back runs in the other engines. */
const SECURE_COOKIES = 'WebKit drops Secure cookies set over http://localhost';

test('the home page shows the forced hero, and the server island reads its own flags', async ({
	page,
	browserName
}) => {
	test.skip(browserName === 'webkit', SECURE_COOKIES);
	await page.goto('/?og-exp=hero:bold,promo:on');
	await expect(page.locator('h1[data-hero]')).toHaveAttribute('data-hero', 'bold');
	// the island's request carries the signed override cookie the page's answer set
	await expect(page.locator('aside[data-promo]')).toHaveAttribute('data-promo', 'on');
});

test('a visitor keeps their hero across reloads', async ({ page, browserName }) => {
	test.skip(browserName === 'webkit', SECURE_COOKIES);
	await page.goto('/');
	const arm = await page.locator('h1[data-hero]').getAttribute('data-hero');
	expect(['control', 'bold']).toContain(arm);
	for (let i = 0; i < 3; i++) {
		await page.reload();
		await expect(page.locator('h1[data-hero]')).toHaveAttribute('data-hero', arm!);
	}
	await expect(page.locator('aside[data-promo]')).toHaveAttribute('data-promo', 'off');
});

test('the router renders the shop page the hero arm picks', async ({ page }) => {
	await page.goto('/shop?og-exp=hero:bold');
	await expect(page.locator('h1[data-shop]')).toHaveAttribute('data-shop', 'bold');
	await page.goto('/shop?og-exp=hero:control');
	await expect(page.locator('h1[data-shop]')).toHaveAttribute('data-shop', 'classic');
});

test('a closed new-nav gate hides /beta, an open one serves it with its load data', async ({
	page
}) => {
	const closed = await page.goto('/beta?og-exp=new-nav:off');
	expect(closed?.status()).toBe(404);
	const open = await page.goto('/beta?og-exp=new-nav:on,hero:bold');
	expect(open?.status()).toBe(200);
	await expect(page.locator('[data-beta-hero]')).toHaveText('bold');
});

test('a first visit to a router page keeps the browser id, so its arm holds on reload', async ({
	page,
	context,
	browserName
}) => {
	test.skip(browserName === 'webkit', SECURE_COOKIES);
	await page.goto('/shop');
	const vid = (await context.cookies()).find((c) => c.name === 'og-vid');
	expect(vid, 'the answer sent the browser id its decision used').toBeDefined();
	const arm = await page.locator('h1[data-shop]').getAttribute('data-shop');
	for (let i = 0; i < 3; i++) {
		await page.reload();
		await expect(page.locator('h1[data-shop]')).toHaveAttribute('data-shop', arm!);
	}
});
