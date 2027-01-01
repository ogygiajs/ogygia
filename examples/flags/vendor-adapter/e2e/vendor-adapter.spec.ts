// The vendor adapter in a real browser: Acme (an in-process stand-in) decides, fills traits and
// receives events through `acmeFlags()`.
import { test, expect, type BrowserContext } from '@playwright/test';

/** A browser id of this engine's own: the stand-in vendor keeps its profiles and events for the
 *  server's life, which every engine's run shares. */
const own = (vid: string) => `${vid}-${test.info().project.name}`;

async function as_visitor(context: BrowserContext, vid: string): Promise<void> {
	await context.clearCookies();
	await context.addCookies([{ name: 'og-vid', value: vid, url: test.info().project.use.baseURL! }]);
}

test('Acme decides the checkout button', async ({ page }) => {
	await page.goto('/');
	const cta = page.locator('button[data-cta]');
	await expect(cta).toHaveAttribute('data-by', 'adapter:acme');
	expect(['buy', 'order']).toContain(await cta.getAttribute('data-cta'));
});

test("Acme's kill switch pauses checkout on the next request", async ({ page, request }) => {
	await page.goto('/');
	await expect(page.locator('[data-maintenance]')).toHaveCount(0);
	await request.post('/admin/maintenance', { data: { on: true } });
	try {
		await page.reload();
		await expect(page.locator('[data-maintenance]')).toBeVisible();
		await expect(page.locator('button[data-cta]')).toBeDisabled();
	} finally {
		await request.post('/admin/maintenance', { data: { on: false } });
	}
});

test("a pro visitor's badge comes from Acme's profile, through the plan trait", async ({
	page,
	context,
	request
}) => {
	const vid = own('visitor-pro');
	await as_visitor(context, vid);
	await page.goto('/');
	await expect(page.locator('[data-pro]')).toHaveCount(0);
	await request.post('/admin/profile', { data: { key: vid, plan: 'pro' } });
	await page.reload();
	await expect(page.locator('[data-pro]')).toBeVisible();
});

test('a purchase reaches Acme with the arm the visitor saw, and the view with it', async ({
	page,
	context,
	request
}) => {
	const vid = own('visitor-buy');
	await as_visitor(context, vid);
	await page.goto('/');
	const arm = await page.locator('button[data-cta]').getAttribute('data-cta');
	await page.locator('button[data-cta]').click();
	await expect(page.locator('[data-bought]')).toBeVisible();
	const mine = async () =>
		(
			(await (await request.get('/admin/events')).json()) as Array<
				Record<string, unknown> & { identity: { vid?: string } }
			>
		).filter((e) => e.identity.vid === vid);
	await expect.poll(mine).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ kind: 'exposure', flag: 'checkout-cta', variant: arm }),
			expect.objectContaining({
				kind: 'track',
				name: 'purchase',
				value: 42,
				assignments: { 'checkout-cta': arm }
			})
		])
	);
});
