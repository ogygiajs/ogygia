// A layout's drop-in setContext holds a store with a method of its own (#2385, decision 144).
// Usage: pnpm exec playwright test ctx-store-method
import { test, expect } from '@ogygia/tooling/e2e';
import { server_log_since } from '@ogygia/tooling/e2e/server-log.ts';

const REFUSED_RE = /store_method_cannot_cross[\s\S]*cart|cart[\s\S]*store_method_cannot_cross/;

test('a streamed page renders whole when its layout sets a store with a method of its own that no island reads, and the server says which key stayed behind', async ({
	page
}, info) => {
	const tag = `${info.project.name}-${info.workerIndex}-${Date.now()}`;
	const response = await page.goto(`/ctx-store-method?tag=${tag}`);
	expect(response?.status()).toBe(200);
	await expect(page.locator('[data-server-cart]')).toHaveAttribute('data-server-cart', '3');
	await expect(page.locator('[data-theme-reader]')).toHaveAttribute('data-theme-reader', 'dark');
	await expect(page.locator('[data-pd-slow]')).toHaveText('slow: STREAMED-VALUE');
	await expect(page.locator('[data-page-end]')).toBeVisible();
	expect(await response!.text()).toMatch(/<\/html>[\s\S]*STREAMED-VALUE/);
	await expect
		.poll(() => server_log_since(0))
		.toMatch(new RegExp(`store_method_cannot_cross[\\s\\S]*cart-${tag}`));
});

test('an island that reads that store fails loud with the code, naming the key', async ({
	page
}) => {
	const said: string[] = [];
	page.on('pageerror', (e) => said.push(e.message));
	page.on('console', (m) => said.push(m.text()));
	const response = await page.goto('/ctx-store-method/read');
	expect(response?.status()).toBe(200);
	await expect.poll(() => said.join('\n')).toMatch(REFUSED_RE);
});
