import { test, check, sleep } from '@ogygia/tooling/e2e';
import type { Page } from '@playwright/test';

const asleep = async (page: Page) =>
	(await page.locator('[data-below] ogygia-region[data-hydrated]').count()) === 0 &&
	(await page.locator('[data-below] [data-woke]').count()) === 0;

test('an empty region that wakes when visible, below the fold, stays asleep on load and wakes once scrolled to (#2722)', async ({
	page
}) => {
	await page.goto('/empty-region/', { waitUntil: 'networkidle' });
	await sleep(1500);
	check('asleep before the scroll', await asleep(page));
	await page.locator('[data-below]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
	await page.waitForSelector('[data-below] [data-woke]', { timeout: 10_000 });
});

test('an empty region that wakes when visible, last on the page, stays asleep on load and wakes once scrolled to (#2722)', async ({
	page
}) => {
	await page.goto('/empty-region/last/', { waitUntil: 'networkidle' });
	await sleep(1500);
	check('asleep before the scroll', await asleep(page));
	await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
	await page.waitForSelector('[data-below] [data-woke]', { timeout: 10_000 });
});

test("an empty region's server markup holds nothing between its tags, so the page's empty-region style matches it before any script runs (#2722)", async ({
	browser
}) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const page = await context.newPage();
	await page.goto('/empty-region/');
	const regions = page.locator('ogygia-region');
	check('the page has a region', (await regions.count()) === 1);
	check(
		'it matches :empty',
		await regions.first().evaluate((el) => el.matches(':empty')),
		await regions.first().evaluate((el) => JSON.stringify(el.innerHTML))
	);
	await context.close();
});

const spots = (page: Page) =>
	page.evaluate(() =>
		Array.from(document.querySelectorAll('[data-flex] > span, [data-grid] > span'), (el) => {
			const r = el.getBoundingClientRect();
			return [r.x, r.y, r.width, r.height].map(Math.round).join(',');
		})
	);

test('empty regions in a flex row and a grid move nothing between first paint and boot (#2722)', async ({
	browser,
	page
}) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const painted = await context.newPage();
	await painted.goto('/empty-region/flex/');
	const first = await spots(painted);
	await context.close();
	await page.goto('/empty-region/flex/', { waitUntil: 'networkidle' });
	await page.waitForFunction(() => document.querySelector('ogygia-region') !== null);
	await sleep(500);
	const booted = await spots(page);
	check(
		'the same boxes',
		JSON.stringify(first) === JSON.stringify(booted),
		`${first.join(' ')} / ${booted.join(' ')}`
	);
});
