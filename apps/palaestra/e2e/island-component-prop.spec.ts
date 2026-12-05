import { test, check } from '@ogygia/tooling/e2e';

test.describe('a component passed as an island prop is refused, never frozen to its default render (#2522)', () => {
	test('Browser', async ({ page }) => {
		const res = await page.goto('/island-component-prop', { waitUntil: 'networkidle' });
		check('the server refuses the page', res?.status() === 500, `status=${res?.status()}`);
		check(
			"the component's default render never reaches the page",
			!(await page.content()).includes('card body')
		);
	});
});
