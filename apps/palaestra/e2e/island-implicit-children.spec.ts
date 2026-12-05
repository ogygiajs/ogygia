import { test, check } from '@ogygia/tooling/e2e';

test.describe('implicit children a component hands to an island cross as a snippet (#2531)', () => {
	test('Browser', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(e.message));
		page.on('console', (m) => {
			if (m.type() === 'error') errors.push(`console: ${m.text()}`);
		});
		const res = await page.goto('/island-implicit-children', { waitUntil: 'networkidle' });
		check('the page renders', res?.status() === 200, `status=${res?.status()}`);
		check(
			'as a prop',
			(await page.locator('[data-ic="body"] [data-ic-child]').textContent()) === 'hi'
		);
		check(
			'inside an array of objects',
			(await page.locator('[data-ic="tab"] [data-ic-child]').textContent()) === 'hi'
		);
		check('no page errors', errors.length === 0, errors.join(' | '));
	});
});
