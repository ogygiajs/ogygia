// What one page view costs the server in page-facts lookups, and in runs of the page's own `load`
// (a lookup runs only the loads that return the keys its holes read). The lab page has three holes
// that load at once and read the layout's `locale`, one that loads at once and reads nothing, and
// one that loads when seen and reads `locale`.
// A page view keeps the facts its render recorded for its holes from the same browser (#2371), so
// those holes look nothing up. The tests of what a lookup costs send the holes as another browser
// would (another accept-language): they miss the kept facts and look their page up.
// Usage: pnpm exec playwright test page-facts-count
import { expect, test, type Page } from '@playwright/test';

/** The page's hole requests go out as another browser's: they never match the page view. */
async function holes_from_another_browser(page: Page): Promise<void> {
	await page.route('**/__ogygia__**', (route) =>
		route.continue({
			headers: { ...route.request().headers(), 'accept-language': 'x-another-browser' }
		})
	);
}

test("a page's holes reuse the facts its render recorded: one page view runs no lookup and one page load", async ({
	page
}, info) => {
	const slug = `kept-${info.project.name}-${info.retry}-${Date.now()}`;
	await page.goto(`/page-facts-count/${slug}`);
	await expect(page.locator('[data-pfc="locale"]')).toHaveCount(4);
	await expect(page.locator('[data-pfc="locale"]').first()).toHaveText('en');
	await expect(page.locator('[data-pfc="plain"]')).toHaveText('plain');
	const counts = await (await page.request.get(`/page-facts-count/counts/${slug}`)).json();
	expect(counts).toEqual({ lookups: 0, page_loads: 1 });
});

test("a page's holes that read the page's own key reuse its facts too: no lookup, no second page load", async ({
	page
}, info) => {
	const slug = `kept-both-${info.project.name}-${info.retry}-${Date.now()}`;
	await page.goto(`/page-facts-count/${slug}/both`);
	await expect(page.locator('[data-pfc="locale"]')).toHaveText('en');
	await expect(page.locator('[data-pfc="heavy"]')).toHaveText(`heavy ${slug}`);
	const counts = await (await page.request.get(`/page-facts-count/counts/${slug}`)).json();
	expect(counts).toEqual({ lookups: 0, page_loads: 1 });
});

test('the holes a page loads at once look their page up once: they go in one request, and reading only a layout key they run no page load', async ({
	page
}, info) => {
	const slug = `eager-${info.project.name}-${info.retry}-${Date.now()}`;
	await holes_from_another_browser(page);
	const holes: { method: string; url: string }[] = [];
	page.on('request', (r) => {
		if (r.url().includes('__ogygia__')) holes.push({ method: r.method(), url: r.url() });
	});
	await page.goto(`/page-facts-count/${slug}`);
	await expect(page.locator('[data-pfc="locale"]')).toHaveCount(4);
	await expect(page.locator('[data-pfc="locale"]').first()).toHaveText('en');
	await expect(page.locator('[data-pfc="plain"]')).toHaveText('plain');
	const counts = await (await page.request.get(`/page-facts-count/counts/${slug}`)).json();
	expect(counts).toEqual({ lookups: 2, page_loads: 1 });
	expect(holes.filter((h) => h.method === 'POST')).toHaveLength(1);
});

test('a batch whose holes read the layout’s key and the page’s looks its page up once, and that lookup runs the page load', async ({
	page
}, info) => {
	const slug = `both-${info.project.name}-${info.retry}-${Date.now()}`;
	await holes_from_another_browser(page);
	await page.goto(`/page-facts-count/${slug}/both`);
	await expect(page.locator('[data-pfc="locale"]')).toHaveText('en');
	await expect(page.locator('[data-pfc="heavy"]')).toHaveText(`heavy ${slug}`);
	const counts = await (await page.request.get(`/page-facts-count/counts/${slug}`)).json();
	expect(counts).toEqual({ lookups: 1, page_loads: 2 });
});

test('a hole handed a live value whose method reads the page’s key looks its page up with every load: the method is code its own tree does not hold', async ({
	page
}, info) => {
	const slug = `code-${info.project.name}-${info.retry}-${Date.now()}`;
	await holes_from_another_browser(page);
	await page.goto(`/page-facts-count/${slug}/code`);
	await expect(page.locator('[data-pfc="locale"]')).toHaveText('en');
	await expect(page.locator('[data-pfc="heavy"]')).toHaveText(`heavy ${slug}`);
	const counts = await (await page.request.get(`/page-facts-count/counts/${slug}`)).json();
	expect(counts).toEqual({ lookups: 1, page_loads: 2 });
});

test('a hole whose tree reads nothing of the page never looks it up; one reading a layout key through a barrel does, gets it, and runs no page load', async ({
	page
}, info) => {
	const slug = `answer-${info.project.name}-${info.retry}-${Date.now()}`;
	await holes_from_another_browser(page);
	await page.goto(`/page-facts-count/${slug}/answer`);
	await expect(page.locator('[data-pfa="format"]')).toHaveText('#1');
	await expect(page.locator('[data-pfa="locale"]')).toHaveText('en');
	const counts = await (await page.request.get(`/page-facts-count/counts/${slug}`)).json();
	expect(counts).toEqual({ lookups: 1, page_loads: 1 });
});
