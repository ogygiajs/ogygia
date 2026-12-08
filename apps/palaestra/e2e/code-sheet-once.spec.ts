// A CODE SHEET COMES BACK AS THE PAGE'S OWN LINK (#2583, #2691 review). Loading an island's file adds
// its CSS (the bundler's preloader writes a full URL); the server writes the same CSS as a relative
// href. After A → X → B, B's head holds the island's stylesheet as many times as a fresh load of B.
//
// Run: pnpm exec playwright test code-sheet-once
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** The page's stylesheet links, by resolved URL, with how many times each is there. */
async function sheet_links(page: Page): Promise<Record<string, number>> {
	return page.evaluate(() => {
		const out: Record<string, number> = {};
		for (const l of document.head.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]'))
			out[l.href] = (out[l.href] ?? 0) + 1;
		return out;
	});
}

test('after A → X → B, the head holds each stylesheet as often as a fresh load of B does', async ({
	page
}) => {
	await page.goto('/code-sheet/b');
	await page.locator('ogygia-region[data-hydrated] [data-code-sheet-btn]').waitFor();
	const fresh = await sheet_links(page);

	await page.goto('/code-sheet/a');
	await page.locator('ogygia-region[data-hydrated] [data-code-sheet-btn]').waitFor();
	const documents: string[] = [];
	page.on('request', (r) => r.resourceType() === 'document' && documents.push(r.url()));
	await page.locator('[data-code-sheet-go]').click();
	await expect(page.locator('[data-code-sheet-page="x"]')).toBeVisible();
	await page.locator('[data-code-sheet-go]').click();
	await expect(page.locator('[data-code-sheet-page="b"]')).toBeVisible();
	await page.locator('ogygia-region[data-hydrated] [data-code-sheet-btn]').waitFor();

	expect(documents, 'both ways were router navigations').toEqual([]);
	expect(await sheet_links(page)).toEqual(fresh);
	await expect(page.locator('[data-code-sheet-btn]')).toHaveCSS('color', 'rgb(10, 120, 90)');
});
