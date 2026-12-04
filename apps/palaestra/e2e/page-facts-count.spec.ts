// What one page view costs the server in page-facts lookups (each runs the page's whole `load`
// again). The lab page has three holes that load at once and read `page.data`, one that loads at
// once and reads nothing, and one that loads when seen and reads it.
// Usage: pnpm exec playwright test page-facts-count
import { expect, test } from '@playwright/test';

test('the holes a page loads at once look their page up once: they go in one request', async ({
	page
}, info) => {
	const slug = `eager-${info.project.name}-${info.retry}-${Date.now()}`;
	const holes: { method: string; url: string }[] = [];
	page.on('request', (r) => {
		if (r.url().includes('__ogygia__')) holes.push({ method: r.method(), url: r.url() });
	});
	await page.goto(`/page-facts-count/${slug}`);
	await expect(page.locator('[data-pfc="locale"]')).toHaveCount(4);
	await expect(page.locator('[data-pfc="locale"]').first()).toHaveText('en');
	await expect(page.locator('[data-pfc="plain"]')).toHaveText('plain');
	const counts = await (await page.request.get(`/page-facts-count/counts/${slug}`)).json();
	expect(counts).toEqual({ lookups: 2, page_loads: 3 });
	expect(holes.filter((h) => h.method === 'POST')).toHaveLength(1);
});

test('holes whose trees read nothing of the page never look it up; one reading a key through a barrel does, and gets it', async ({
	page
}, info) => {
	const slug = `answer-${info.project.name}-${info.retry}-${Date.now()}`;
	await page.goto(`/page-facts-count/${slug}/answer`);
	await expect(page.locator('[data-pfa="busy"]')).toHaveText('idle');
	await expect(page.locator('[data-pfa="format"]')).toHaveText('#1');
	await expect(page.locator('[data-pfa="locale"]')).toHaveText('en');
	const counts = await (await page.request.get(`/page-facts-count/counts/${slug}`)).json();
	expect(counts).toEqual({ lookups: 1, page_loads: 2 });
});
