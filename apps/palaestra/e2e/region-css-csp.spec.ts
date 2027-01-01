import { test, check, expect } from '@ogygia/tooling/e2e';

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

test("a deferred region's kept sheet that lands after the page's policy was sent applies under a strict style policy: it comes as a link to its built file (#2738)", async ({
	page
}) => {
	await page.goto('/region-css-csp-hole');
	const hole = page.locator('[data-inline-css-hole]');
	await hole.waitFor({ timeout: 10_000 });
	await expect
		.poll(() => hole.evaluate((el) => getComputedStyle(el).wordSpacing), { timeout: 10_000 })
		.toBe('5px');
});

test("a router answer's kept sheet applies under the first page's strict style policy: it comes as a link to its built file (#2738)", async ({
	page
}) => {
	await page.goto('/region-css-csp-hole');
	await page.locator('[data-inline-css-hole]').waitFor({ timeout: 10_000 });
	const spa = page.waitForRequest((r) => r.url().includes('/region-css-csp/self'));
	await page.locator('[data-to-csp-styled]').click();
	check('the router fetched the page', (await spa).headers()['x-ogygia-spa'] !== undefined);
	const styled = page.locator('[data-csp-styled]');
	await styled.waitFor({ timeout: 10_000 });
	await expect
		.poll(() => styled.evaluate((el) => getComputedStyle(el).color), { timeout: 10_000 })
		.toBe(color);
});
