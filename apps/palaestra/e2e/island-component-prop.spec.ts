import { test, check } from '@ogygia/tooling/e2e';
import { server_log_since, server_log_size } from '@ogygia/tooling/e2e/server-log.ts';

const said = (text: string): string => decodeURIComponent(text.replace(/\+/g, ' '));

test.describe('a component passed as an island prop is refused, never frozen to its default render (#2522)', () => {
	test('Browser', async ({ page }) => {
		const from = server_log_size();
		const res = await page.goto('/island-component-prop', { waitUntil: 'networkidle' });
		check('the server refuses the page', res?.status() === 500, `status=${res?.status()}`);
		check(
			"the component's default render never reaches the page",
			!(await page.content()).includes('card body')
		);
		let log = '';
		for (let i = 0; i < 20 && !said(log).includes('Svelte component'); i++) {
			await page.waitForTimeout(100);
			log = server_log_since(from);
		}
		check(
			'the server says the prop holds a component',
			said(log).includes('function_prop_cannot_cross') &&
				said(log).includes('prop `as`') &&
				said(log).includes('it is a Svelte component'),
			said(log).slice(0, 400)
		);
	});
});
