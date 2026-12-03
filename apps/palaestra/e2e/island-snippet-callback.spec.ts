import { test, check } from '@ogygia/tooling/e2e';

test.describe('a callback on an island inside a live snippet builds and fires in the browser', () => {
	test('Browser', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(e.message));
		page.on('console', (m) => {
			if (m.type() === 'error') errors.push(`console: ${m.text()}`);
		});
		const res = await page.goto('/island-snippet-callback', { waitUntil: 'networkidle' });
		check('the page renders', res?.status() === 200, `status=${res?.status()}`);

		await page.evaluate(() =>
			window.addEventListener('saved', () => (document.body.dataset.saved = 'yes'))
		);
		await page.locator('[data-portable-bar] [data-save]').click();
		await page.waitForFunction(() => document.body.dataset.saved === 'yes', null, {
			timeout: 5000
		});
		check(
			'the callback ran in the browser',
			(await page.evaluate(() => document.body.dataset.saved)) === 'yes'
		);
		check('no page errors', errors.length === 0, errors.join(' | '));
	});
});
