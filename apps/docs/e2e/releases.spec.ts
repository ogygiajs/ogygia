/**
 * The Releases pages (docs app): every package's releases from its CHANGELOG.md, read at build.
 *
 *   pnpm turbo run e2e --filter=docs
 *
 * `/releases` groups each version's packages in one card; each filter is a link to its own
 * prerendered page, so they work with JavaScript off. `/releases/<package>` is one package's history.
 *
 * Self-booting: the docs app's `vite dev` comes up in `beforeAll` and is torn down after.
 */
import { test, expect, REPO as root } from '@ogygia/tooling/e2e';
import { port, spawn_server, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';

const PORT = port(5174);
const base = `http://127.0.0.1:${PORT}`;

let srv: SpawnedServer | undefined;

test.beforeAll(async () => {
	test.setTimeout(5 * 60_000);
	srv = await spawn_server({
		cmd: 'pnpm',
		args: [
			'--filter',
			'docs',
			'exec',
			'vite',
			'dev',
			'--port',
			String(PORT),
			'--strictPort',
			'--host',
			'127.0.0.1'
		],
		cwd: root,
		app: `${root}/apps/docs`,
		url: `${base}/releases`,
		timeout_ms: 180_000
	});
});
test.afterAll(() => srv?.kill());

const card = (page: import('@playwright/test').Page, version: string) =>
	page.locator(`[data-release-version="${version}"]`);

const awake = async (page: import('@playwright/test').Page) => {
	await page.goto(`${base}/releases`);
	await expect(page.getByRole('button', { name: 'Expand all' })).toBeVisible();
};

test('the releases page lists 0.13.0 with the packages released in it, however many came after', async ({
	page
}) => {
	await awake(page);
	const v = card(page, '0.13.0');
	await expect(v).toBeVisible();
	await v.locator('summary').click();
	await expect(v).toHaveAttribute('open');
	for (const name of ['ogygia', '@ogygia/core', '@ogygia/machine'])
		await expect(v.locator('[data-release-package]', { hasText: name }).first()).toBeVisible();
	// its lines keep their PR links
	await expect(
		v.locator('a[href^="https://github.com/ogygiajs/ogygia/pull/"]').first()
	).toBeVisible();
});

test('expand all opens every version and collapse all folds every one', async ({ page }) => {
	await awake(page);
	const cards = page.locator('details[data-release-version]');
	const total = await cards.count();
	expect(total).toBeGreaterThan(6);
	const open = await cards.evaluateAll((all) => all.map((d) => (d as HTMLDetailsElement).open));
	expect(open).toEqual(Array.from({ length: total }, (_, i) => i < 3));
	await page.getByRole('button', { name: 'Expand all' }).click();
	await expect(page.locator('details[data-release-version]:not([open])')).toHaveCount(0);
	await page.getByRole('button', { name: 'Collapse all' }).click();
	await expect(page.locator('details[data-release-version][open]')).toHaveCount(0);
});

test.describe('with JavaScript off', () => {
	test.use({ javaScriptEnabled: false });

	test('a type filter is a link to its own page: Patch lists patch releases only', async ({
		page
	}) => {
		await page.goto(`${base}/releases`);
		await page.getByRole('link', { name: 'Patch', exact: true }).click();
		await expect(page).toHaveURL(/\/releases\/patch$/);
		await expect(card(page, '0.12.3')).toBeVisible();
		await expect(card(page, '0.13.0')).toHaveCount(0);
	});

	test('the server folds all but the newest three versions, so the older notes are never laid out, and a folded one still opens (#2664)', async ({
		page
	}) => {
		await page.goto(`${base}/releases`);
		const cards = page.locator('details[data-release-version]');
		const open = await cards.evaluateAll((all) => all.map((d) => (d as HTMLDetailsElement).open));
		expect(open.length).toBeGreaterThan(6);
		expect(open).toEqual(open.map((_, i) => i < 3));
		const oldest = cards.last();
		const notes_laid_out = () => oldest.locator('.body').evaluate((b) => b.checkVisibility());
		expect(await notes_laid_out()).toBe(false);
		await oldest.locator('summary').click();
		await expect(oldest).toHaveAttribute('open');
		expect(await notes_laid_out()).toBe(true);
		await expect(page.getByRole('button', { name: 'Expand all' })).toHaveCount(0);
	});
});

for (const js of [true, false])
	test.describe(`with JavaScript ${js ? 'on' : 'off'}`, () => {
		test.use({ javaScriptEnabled: js });
		const shown_open = async (page: import('@playwright/test').Page, version: string) => {
			const v = card(page, version);
			await expect(v).toHaveAttribute('open');
			await expect(v.locator('summary')).toBeInViewport();
			await expect
				.poll(async () => {
					const summary = await v.locator('summary').boundingBox();
					const header = await page.locator('header.site-nav').boundingBox();
					return summary ? summary.y - (header ? header.y + header.height : 0) : -1;
				})
				.toBeGreaterThanOrEqual(0);
		};

		test('a deep link on a phone keeps the summary below the top edge', async ({ page }) => {
			await page.setViewportSize({ width: 390, height: 844 });
			await page.goto(`${base}/releases#v0.13.0`);
			await shown_open(page, '0.13.0');
		});

		test('a deep link to a wrapped summary leaves it below the fixed header (#2673)', async ({
			page
		}) => {
			if (js) await awake(page);
			else await page.goto(`${base}/releases`);
			await page.evaluate(() => {
				const style = document.createElement('style');
				style.textContent = 'summary { max-width: 90px; }';
				document.head.append(style);
			});
			await page.locator('aside.rail a[href="#v0.13.0"]').click();
			await shown_open(page, '0.13.0');
		});

		test('a link to a folded version opens its card, with its summary on screen (#2664)', async ({
			page,
			browserName
		}) => {
			test.fixme(
				!js && browserName === 'webkit',
				'WebKit scrolls before it opens the card (#2670)'
			);
			await page.goto(`${base}/releases#v0.13.0`);
			await shown_open(page, '0.13.0');
		});

		test('a versions rail link to a folded version opens its card, with its summary on screen', async ({
			page
		}) => {
			if (js) await awake(page);
			else await page.goto(`${base}/releases`);
			await expect(card(page, '0.13.0')).not.toHaveAttribute('open');
			await page.locator('aside.rail a[href="#v0.13.0"]').click();
			await shown_open(page, '0.13.0');
		});
	});

test('one package has its own page, with only its own releases', async ({ page }) => {
	await page.goto(`${base}/releases/machine`);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('@ogygia/machine');
	await expect(card(page, '0.13.0')).toBeVisible();
	await expect(page.locator('[data-release-package]', { hasText: '@ogygia/core' })).toHaveCount(0);
});
