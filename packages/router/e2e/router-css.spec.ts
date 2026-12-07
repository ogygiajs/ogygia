// A router page's component CSS reaches the page however the router module imports it (#2421): a
// page it imports with `import()` is styled like one it imports with itself.
import { test, expect } from '@playwright/test';

test.describe('server router page CSS', () => {
	test('a page the router module imports with import() has its component CSS linked', async ({
		page
	}) => {
		await page.goto('/rtr/lazy');
		const heading = page.getByTestId('lazy');
		await expect(heading).toBeVisible();
		await expect(heading).toHaveCSS('color', 'rgb(0, 128, 128)');
	});
});
