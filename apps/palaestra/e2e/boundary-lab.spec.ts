// The boundary lab shows what crosses an island boundary and what cannot (#2551, decision 155).
// Usage: pnpm exec playwright test boundary-lab
import { test, expect } from '@ogygia/tooling/e2e';
import { server_log_since, server_log_size } from '@ogygia/tooling/e2e/server-log.ts';

test('both lab islands hydrate and stay live while the page sets a store with a method of its own, and the lab shows that store refused with its code', async ({
	page
}) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error') errors.push(m.text());
	});
	const from = server_log_size();
	const response = await page.goto('/boundary-lab');
	expect(response?.status()).toBe(200);
	const a = page.locator('[data-lab="A"]');
	const b = page.locator('[data-lab="B"]');
	await expect(a.locator('[data-rough]')).toContainText('store_method_cannot_cross');
	await expect(b.locator('[data-rough]')).toContainText('store_method_cannot_cross');
	const before = await b.locator('[data-tally]').textContent();
	await a.locator('[data-bump]').click();
	await expect(b.locator('[data-tally]')).not.toHaveText(before ?? '');
	await expect
		.poll(() => server_log_since(from))
		.toMatch(/store_method_cannot_cross[^\n]*(?:%60rough%60|`rough`)/);
	expect(errors).toEqual([]);
});
