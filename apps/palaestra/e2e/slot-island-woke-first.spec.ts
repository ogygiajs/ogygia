// An island in another island's slot that wakes before its host: the host re-creates its slot from
// the server's markup, not from the island the browser has already woken (#2429).
// Usage: pnpm exec playwright test slot-island-woke-first
import { expect, test, test_fetch } from '@ogygia/tooling/e2e';
import type { Page } from '@playwright/test';

async function woke_first_then_shown_again(page: Page, path: string): Promise<void> {
	const warnings: string[] = [];
	page.on('console', (m) => {
		if (m.type() === 'warning' || m.type() === 'error') warnings.push(m.text());
	});
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/_app/immutable/chunks/*.js', async (route) => {
		const response = await test_fetch(route);
		const body = await response.text();
		if (body.includes('data-card-toggle')) await held;
		await route.fulfill({ response, body });
	});
	await page.goto(path, { waitUntil: 'commit' });
	const bumper = page.locator('ogygia-region:has(> [data-bumper])');
	await expect(bumper).toHaveAttribute('data-hydrated', /.*/);
	release();
	const shell = page.locator('ogygia-region:has([data-card-toggle])').first();
	await expect(shell).toHaveAttribute('data-hydrated', /.*/);
	const toggle = page.locator('[data-card-toggle]').first();
	await toggle.click();
	await expect(page.locator('[data-bumper]')).toHaveCount(0);
	await toggle.click();
	await expect(page.locator('[data-bumper-n]')).toHaveText('5');
	await page.locator('[data-bumper]').click();
	await expect(page.locator('[data-bumper-n]')).toHaveText('6');
	expect(warnings.filter((w) => /hydration_mismatch|hydration_discarded/.test(w))).toEqual([]);
}

test('an island that woke before its host hydrates again without a mismatch when the host shows its slot again', async ({
	page
}) => {
	await woke_first_then_shown_again(page, '/island-children');
});

test('a host over 512 KB keeps its slot from before the island in it woke, so showing the slot again does not mismatch (#2526)', async ({
	page
}) => {
	await woke_first_then_shown_again(page, '/island-children-big');
});
