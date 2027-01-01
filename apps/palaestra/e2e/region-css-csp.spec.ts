import { test, check } from '@ogygia/tooling/e2e';

const color = 'rgb(1, 2, 3)';

for (const policy of ['self', 'hash', 'nonce'] as const)
	test(`an island's inlined sheet applies under a strict style policy (${policy}) (#2731)`, async ({
		page
	}) => {
		const response = page.waitForResponse((r) => r.url().includes(`/region-css-csp/${policy}`));
		await page.goto(`/region-css-csp/${policy}`);
		const csp = (await (await response).allHeaders())['content-security-policy'] ?? '';
		check(
			'the sheet is inlined',
			(await page.locator('style[data-ogygia-region-css]').count()) > 0
		);
		const got = await page
			.locator('[data-csp-styled]')
			.evaluate((el) => getComputedStyle(el).color);
		check('the sheet applies', got === color, `${got} under ${csp}`);
	});

test("an island's inlined sheet under 'unsafe-inline' with no nonce or hash applies, and the policy is left as it was (#2731)", async ({
	page
}) => {
	const response = page.waitForResponse((r) => r.url().includes('/region-css-csp/unsafe-inline'));
	await page.goto('/region-css-csp/unsafe-inline');
	const csp = (await (await response).allHeaders())['content-security-policy'] ?? '';
	check('the policy is untouched', csp === "style-src 'self' 'unsafe-inline'", csp);
	const got = await page.locator('[data-csp-styled]').evaluate((el) => getComputedStyle(el).color);
	check('the sheet applies', got === color, got);
});

test("known limit (#2731): a deferred region's inlined sheet that lands after the page's policy was sent is blocked under a strict style policy", async ({
	page
}) => {
	await page.goto('/region-css-csp-hole');
	const hole = page.locator('[data-inline-css-hole]');
	await hole.waitFor({ timeout: 10_000 });
	const spacing = await hole.evaluate((el) => getComputedStyle(el).wordSpacing);
	check("the sheet's rules do not apply", spacing !== '5px', spacing);
});
