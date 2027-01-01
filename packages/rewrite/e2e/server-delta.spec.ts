// A KEPT REGION KEEPS ITS REWRITE SHEET (#2582): on a router navigation whose server skips a region the
// browser already has, the page sheet that region's rewrite asked for stays in the head while the
// region does. Against the restore lab built with serverDelta on (playwright.delta.config.ts).
import { expect, test } from '@playwright/test';

test('a kept region keeps its page sheet: the next page’s server skips the region, and the sheet stays while the region does (#2582)', async ({
	page
}) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto('/restore-lab/keep-a');
	await page.locator('ogygia-region[data-hydrated] [data-kept-count]').click();
	const color = () => page.locator('[data-kept-tag]').evaluate((el) => getComputedStyle(el).color);
	expect(await color()).toBe('rgb(1, 2, 3)');
	const bodies: Promise<string>[] = [];
	page.on('response', (r) => {
		if (r.url().endsWith('/restore-lab/keep-b')) bodies.push(r.text());
	});
	await page.locator('[data-keep-go]').click();
	await expect(page.locator('[data-keep-page="b"]')).toBeVisible();
	expect(await Promise.all(bodies), 'the server skipped the kept region').toEqual([
		expect.stringContaining('data-og-skipped')
	]);
	await expect(page.locator('[data-kept-count]')).toHaveText('kept 1');
	expect(await page.locator('head style[data-og-head="demo-tag.page"]').count()).toBe(1);
	expect(await color()).toBe('rgb(1, 2, 3)');
	expect(errors).toEqual([]);
});
