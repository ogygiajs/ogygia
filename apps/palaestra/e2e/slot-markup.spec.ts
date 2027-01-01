// A host that shows its slot again rebuilds it from the server's markup, whatever the islands in it
// did meanwhile: woke first, still waking, failed, nested in another slot, or inside a hole (#2429).
// Usage: pnpm exec playwright test slot-markup
import type { Page } from '@playwright/test';
import { expect, test, test_fetch } from '@ogygia/tooling/e2e';

async function hold(page: Page, marker: string): Promise<() => void> {
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/_app/immutable/**/*.js', async (route) => {
		const response = await test_fetch(route);
		const body = await response.text();
		if (body.includes(marker)) await held;
		await route.fulfill({ response, body });
	});
	return release;
}

function mismatches(page: Page): string[] {
	const said: string[] = [];
	page.on('console', (m) => {
		if (/hydration_mismatch|hydration_discarded/.test(m.text())) said.push(m.text());
	});
	return said;
}

const region = (page: Page, inside: string) =>
	page.locator(inside).first().locator('xpath=ancestor::ogygia-region[1]');

async function flip(page: Page, button: string): Promise<void> {
	await page.locator(button).click();
	await page.locator(button).click();
}

test('two hosts, one slot holding two islands, rebuild from the server once the islands in them woke first', async ({
	page
}) => {
	const said = mismatches(page);
	const release = await hold(page, 'data-fold-flip');
	await page.goto('/slot-markup/several', { waitUntil: 'commit' });
	for (const name of ['a', 'b', 'c'])
		await expect(region(page, `[data-tally="${name}"]`)).toHaveAttribute('data-hydrated', /.*/);
	release();
	await expect(region(page, '[data-fold="one"]')).toHaveAttribute('data-hydrated', /.*/);
	await expect(region(page, '[data-fold="two"]')).toHaveAttribute('data-hydrated', /.*/);
	await flip(page, '[data-fold-flip="one"]');
	await flip(page, '[data-fold-flip="two"]');
	for (const name of ['a', 'b', 'c']) await page.locator(`[data-tally="${name}"]`).click();
	await expect(page.locator('[data-tally="a"]')).toHaveText('2');
	await expect(page.locator('[data-tally="b"]')).toHaveText('3');
	await expect(page.locator('[data-tally="c"]')).toHaveText('4');
	expect(said).toEqual([]);
});

test('slots nested in slots rebuild from the server at each level once the island inside woke first', async ({
	page
}) => {
	const said = mismatches(page);
	const release = await hold(page, 'data-fold-flip');
	await page.goto('/slot-markup/nested', { waitUntil: 'commit' });
	await expect(region(page, '[data-tally="nested"]')).toHaveAttribute('data-hydrated', /.*/);
	release();
	await expect(region(page, '[data-fold="outer"]')).toHaveAttribute('data-hydrated', /.*/);
	await expect(region(page, '[data-fold="inner"]')).toHaveAttribute('data-hydrated', /.*/);
	await flip(page, '[data-fold-flip="inner"]');
	await expect(page.locator('[data-tally="nested"]')).toHaveText('4');
	await flip(page, '[data-fold-flip="outer"]');
	await expect(region(page, '[data-fold="inner"]')).toHaveAttribute('data-hydrated', /.*/);
	await flip(page, '[data-fold-flip="inner"]');
	await page.locator('[data-tally="nested"]').click();
	await expect(page.locator('[data-tally="nested"]')).toHaveText('5');
	expect(said).toEqual([]);
});

test('a slot whose island failed to hydrate is rebuilt from the server markup', async ({
	page
}) => {
	const said = mismatches(page);
	const failed = page.waitForEvent('console', (m) => m.type() === 'error');
	const release = await hold(page, 'data-fold-flip');
	await page.goto('/slot-markup/failed', { waitUntil: 'commit' });
	await failed;
	release();
	await expect(region(page, '[data-fold="failed"]')).toHaveAttribute('data-hydrated', /.*/);
	await flip(page, '[data-fold-flip="failed"]');
	await expect(page.locator('[data-breaks]')).toHaveText('server text');
	expect(said).toEqual([]);
});

test('a slot shown again while its island is still waking rebuilds from the server, and the island wakes', async ({
	page
}) => {
	const said = mismatches(page);
	const release = await hold(page, 'data-tally');
	await page.goto('/slot-markup/mid-wake', { waitUntil: 'commit' });
	await expect(region(page, '[data-fold="mid"]')).toHaveAttribute('data-hydrated', /.*/);
	await flip(page, '[data-fold-flip="mid"]');
	release();
	await expect(region(page, '[data-tally="mid"]')).toHaveAttribute('data-hydrated', /.*/);
	await page.locator('[data-tally="mid"]').click();
	await expect(page.locator('[data-tally="mid"]')).toHaveText('8');
	expect(said).toEqual([]);
});

test('a host inside a server region rebuilds its slot from the answer once the island in it woke first', async ({
	page
}) => {
	const said = mismatches(page);
	const release = await hold(page, 'data-fold-flip');
	await page.goto('/slot-markup/hole', { waitUntil: 'commit' });
	await expect(region(page, '[data-tally="hole"]')).toHaveAttribute('data-hydrated', /.*/);
	release();
	await expect(region(page, '[data-fold="hole"]')).toHaveAttribute('data-hydrated', /.*/);
	await flip(page, '[data-fold-flip="hole"]');
	await page.locator('[data-tally="hole"]').click();
	await expect(page.locator('[data-tally="hole"]')).toHaveText('4');
	expect(said).toEqual([]);
});
