// The page store behind its Cloudflare edge, in a real browser: what origin keeps, what the edge
// serves, what an evict takes back, and what is never kept. The app is e2e/app, run behind the
// emulated zone by its scripts/edge-local.ts; `x-og-emulator` says whether the edge answered from
// its copy (`hit`) or asked origin (`miss`).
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

test('a page is rendered once, kept at origin, and served by the edge on a later visit', async ({
	page,
	browserName
}) => {
	const path = `/a/${browserName}-kept`;
	const first = await visit(page, path);
	expect(first.edge).toBe('miss');
	const renders = await until_edge_hit(page, path);
	expect(renders.every((r) => r === first.render)).toBe(true);
});

test('an evict purges the edge copy, and the next visit is rendered anew and kept again', async ({
	page,
	request,
	browserName
}) => {
	const path = `/a/${browserName}-evicted`;
	const [kept] = await until_edge_hit(page, path);
	const res = await request.post('/api/evict', { data: { path } });
	expect(res.ok()).toBe(true);
	expect(await res.json()).toEqual({ resources: 1, failed: 0 });
	// the purges go out after the evict answered
	let fresh = kept!;
	await expect
		.poll(
			async () => {
				fresh = (await visit(page, path)).render;
				return fresh;
			},
			{ intervals: [100, 250, 500], timeout: 15_000 }
		)
		.toBeGreaterThan(kept!);
	const again = await until_edge_hit(page, path);
	expect(again.every((r) => r === fresh)).toBe(true);
});

test('a page that reads the visitor is never kept, at origin or at the edge', async ({
	page,
	context,
	baseURL
}) => {
	await context.addCookies([{ name: 'name', value: 'ada', url: baseURL! }]);
	const seen: { render: number; edge: string }[] = [];
	for (let i = 0; i < 3; i++) seen.push(await visit(page, '/me'));
	await expect(page.locator('h1')).toHaveText('Hello, ada');
	expect(seen.map((v) => v.edge)).toEqual(['miss', 'miss', 'miss']);
	for (let i = 1; i < seen.length; i++) expect(seen[i]!.render).toBe(seen[i - 1]!.render + 1);
});
