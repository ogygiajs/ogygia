// The OpenFeature example in a real browser: openfeature() over a local provider, ofrep() over a
// local OFREP service, and the code's own declarations where neither answers.
import { test, expect, type BrowserContext } from '@playwright/test';

async function as_visitor(context: BrowserContext, vid: string): Promise<void> {
	await context.clearCookies();
	await context.addCookies([{ name: 'og-vid', value: vid, url: test.info().project.use.baseURL! }]);
}

test('the provider decides the flags it has', async ({ page }) => {
	await page.goto('/');
	await expect(page.locator('h1[data-banner]')).toHaveAttribute('data-banner', 'long');
	await expect(page.locator('h1[data-banner]')).toHaveAttribute('data-by', 'adapter:openfeature');
	await expect(page.locator('[data-maintenance-by]')).toHaveAttribute(
		'data-maintenance-by',
		'adapter:openfeature'
	);
});

test('a flag the provider does not have is decided by its declaration', async ({ page }) => {
	await page.goto('/');
	const v2 = page.locator('[data-checkout-v2]');
	await expect(v2).toHaveAttribute('data-checkout-v2', 'false');
	await expect(v2).toHaveAttribute('data-by', 'rollout');
});

test('a kill switch flipped at the provider takes the next request', async ({ page, request }) => {
	await page.goto('/');
	await expect(page.locator('[data-maintenance]')).toHaveCount(0);
	await request.post('/admin/flags', { data: { key: 'maintenance', flag: { value: true } } });
	try {
		await page.reload();
		await expect(page.locator('[data-maintenance]')).toBeVisible();
	} finally {
		await request.post('/admin/flags', { data: { key: 'maintenance', flag: { value: false } } });
	}
});

test("the OFREP service targets on the visitor's browser id", async ({ page, context }) => {
	await as_visitor(context, 'visitor-fast-0001');
	await page.goto('/');
	await expect(page.locator('[data-search]')).toHaveAttribute('data-search', 'fast');
	await expect(page.locator('[data-search]')).toHaveAttribute('data-by', 'adapter:ofrep');
	await as_visitor(context, 'visitor-other-0001');
	await page.goto('/');
	await expect(page.locator('[data-search]')).toHaveAttribute('data-search', 'classic');
});
