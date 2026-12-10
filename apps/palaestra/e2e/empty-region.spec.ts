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

test('a client-only component in a region that wakes when visible, below the fold, stays asleep on load and wakes once scrolled to, though its server markup is comments and whitespace (#2748)', async ({
	browser,
	page
}) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const painted = await context.newPage();
	await painted.goto('/empty-region/client-only/');
	const server = await painted
		.locator('ogygia-region')
		.first()
		.evaluate((el) => ({
			empty: el.matches(':empty'),
			elements: el.childElementCount,
			text: /\S/.test(el.textContent ?? ''),
			html: JSON.stringify(el.innerHTML)
		}));
	await context.close();
	check(
		'server markup: comments and whitespace, not :empty',
		!server.empty && server.elements === 0 && !server.text,
		server.html
	);
	await page.goto('/empty-region/client-only/', { waitUntil: 'networkidle' });
	await sleep(1500);
	check('asleep before the scroll', await asleep(page));
	await page.locator('[data-below]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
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

const slots = (page: Page) =>
	page.evaluate(() => {
		const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
		const p = document.querySelector('[data-flex] [data-woke]')?.getBoundingClientRect();
		return {
			flex_a_to_b: Math.round(box('[data-flex] [data-b]').x - box('[data-flex] [data-a]').right),
			flex_p_width: p ? Math.round(p.width) : 0,
			grid_b_column: Math.round(
				(box('[data-grid] [data-b]').x - box('[data-grid] [data-a]').x) / (80 + 24)
			),
			grid_woke_column: document.querySelector('[data-grid] [data-woke]')
				? Math.round((box('[data-grid] [data-woke]').x - box('[data-grid] [data-a]').x) / (80 + 24))
				: null,
			displays: Array.from(
				document.querySelectorAll('ogygia-region'),
				(r) => getComputedStyle(r).display
			)
		};
	});

test('an empty region takes one flex gap and one grid cell until it wakes (the box that lets it be seen), and once its content lands the content takes that place and the region none (#2722)', async ({
	browser,
	page
}) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const painted = await context.newPage();
	await painted.goto('/empty-region/slot/');
	const before = await slots(painted);
	await context.close();
	check(
		'empty: a box each (inline, made a block by its flex or grid parent)',
		before.displays.join() === 'block,block',
		before.displays.join()
	);
	check(
		'empty: two flex gaps between a and b',
		before.flex_a_to_b === 48,
		String(before.flex_a_to_b)
	);
	check(
		'empty: b in the third grid cell',
		before.grid_b_column === 2,
		String(before.grid_b_column)
	);
	await page.goto('/empty-region/slot/');
	await page.waitForFunction(() => document.querySelectorAll('[data-woke]').length === 2);
	const after = await slots(page);
	check(
		'woken: display contents each',
		after.displays.join() === 'contents,contents',
		after.displays.join()
	);
	check(
		'woken: two flex gaps and the content between a and b, no third gap',
		after.flex_a_to_b === 48 + after.flex_p_width,
		JSON.stringify(after)
	);
	check(
		'woken: the content in the second grid cell',
		after.grid_woke_column === 1,
		JSON.stringify(after)
	);
	check('woken: b stays in the third grid cell', after.grid_b_column === 2, JSON.stringify(after));
});

const b_column = (page: Page) =>
	page.evaluate(() => {
		const x = (sel: string) => document.querySelector(sel)!.getBoundingClientRect().x;
		return Math.round((x('[data-grid] [data-b]') - x('[data-grid] [data-a]')) / (80 + 24));
	});

test('an empty region that wakes on load takes no grid cell, before boot or after it woke (only a visible wake needs a box)', async ({
	browser,
	page
}) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const painted = await context.newPage();
	await painted.goto('/empty-region/load/');
	const before = await b_column(painted);
	await context.close();
	check('before boot: b in the second cell', before === 1, String(before));
	await page.goto('/empty-region/load/');
	await page.waitForSelector('ogygia-region[data-hydrated]', {
		state: 'attached'
	});
	const after = await b_column(page);
	check('woken: b in the second cell', after === 1, String(after));
});

test('an empty region that woke when visible and rendered nothing gives its grid cell back', async ({
	page
}) => {
	await page.goto('/empty-region/woke/');
	await page.waitForSelector('ogygia-region[data-hydrated]', {
		state: 'attached'
	});
	const after = await b_column(page);
	check('woken: b in the second cell', after === 1, String(after));
});
