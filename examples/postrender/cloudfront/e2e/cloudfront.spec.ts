// The app behind its CloudFront edge, in a real browser (scripts/edge-local.ts runs it there):
// a post kept at origin and served by the edge, a publish that evicts it, an account page never
// kept. `x-og-emulator` says whether the edge answered from its copy (`hit`) or asked origin.
import { expect, test, type Page } from '@playwright/test';

/** Visits `path`: the render number the page shows, and how the edge answered. */
async function visit(page: Page, path: string): Promise<{ render: number; edge: string }> {
	const res = await page.goto(path);
	expect(res?.status()).toBe(200);
	const render = Number(await page.locator('[data-render]').getAttribute('data-render'));
	return { render, edge: res!.headers()['x-og-emulator'] ?? '' };
}

/** Visits `path` until the edge answers from its copy; every visit's render number. */
async function until_edge_hit(page: Page, path: string): Promise<number[]> {
	const renders: number[] = [];
	await expect
		.poll(
			async () => {
				const v = await visit(page, path);
				renders.push(v.render);
				return v.edge;
			},
			{ intervals: [100, 250, 500], timeout: 15_000 }
		)
		.toBe('hit');
	return renders;
}

test('a post is rendered once and then served by the edge', async ({ page, browserName }) => {
	const path = `/blog/${browserName}-kept`;
	const first = await visit(page, path);
	expect(first.edge).toBe('miss');
	const renders = await until_edge_hit(page, path);
	expect(renders.every((r) => r === first.render)).toBe(true);
});

test('a publish evicts the edge copy, and the next visit renders the post anew', async ({
	page,
	request,
	browserName
}) => {
	const path = `/blog/${browserName}-published`;
	const [kept] = await until_edge_hit(page, path);
	const res = await request.post('/api/cms-webhook', { data: { path } });
	expect(await res.json()).toEqual({ resources: 1, failed: 0 });
	await expect
		.poll(async () => (await visit(page, path)).render, {
			intervals: [100, 250, 500],
			timeout: 15_000
		})
		.toBeGreaterThan(kept!);
});

test('the account page is never kept', async ({ page, context, baseURL }) => {
	await context.addCookies([{ name: 'session', value: 'ada', url: baseURL! }]);
	const seen: { render: number; edge: string }[] = [];
	for (let i = 0; i < 3; i++) seen.push(await visit(page, '/account'));
	await expect(page.locator('h1')).toHaveText('Hello, ada');
	expect(seen.map((v) => v.edge)).toEqual(['miss', 'miss', 'miss']);
	for (let i = 1; i < seen.length; i++) expect(seen[i]!.render).toBe(seen[i - 1]!.render + 1);
});
