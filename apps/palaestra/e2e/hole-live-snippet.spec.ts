// A live snippet a plain component forwards into a server region (#2452).
// Usage: pnpm exec playwright test hole-live-snippet
import { expect, test } from '@ogygia/tooling/e2e';

test("a live snippet forwarded into a server region renders in the region's answer, with the page data it reads", async ({
	page
}) => {
	await page.goto('/hole-live-snippet');
	await expect(page.locator('[data-hls="hole"] [data-hls="body"]')).toHaveText('ada');
});
