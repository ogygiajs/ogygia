/**
 * The homepage's island shows all at once: the sea, the sand and trunk, the fronds and the moon wait
 * for each other and fade in together, so no piece pops in after the rest (docs app).
 *
 *   pnpm turbo run e2e --filter=docs
 *
 * Self-booting: the docs app's `vite dev` comes up in `beforeAll` and is torn down after.
 */
import { test, expect, REPO as root } from '@ogygia/tooling/e2e';
import type { Page } from '@playwright/test';
import { port, spawn_server, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';

const PORT = port(5174);
const base = `http://127.0.0.1:${PORT}`;

let srv: SpawnedServer | undefined;

test.beforeAll(async () => {
	test.setTimeout(5 * 60_000);
	srv = await spawn_server({
		cmd: 'pnpm',
		args: [
			'--filter',
			'docs',
			'exec',
			'vite',
			'dev',
			'--port',
			String(PORT),
			'--strictPort',
			'--host',
			'127.0.0.1'
		],
		cwd: root,
		app: `${root}/apps/docs`,
		url: `${base}/docs/start/overview`,
		timeout_ms: 180_000
	});
	await fetch(`${base}/`);
});
test.afterAll(() => srv?.kill());

/**
 * The island shows anyway four seconds after its script runs, sea or not. On a busy CI runner the page
 * can take longer than that to load, so the page's clock stands still until the test moves it: the
 * deadline is never the thing a check races.
 */
async function hold_the_clock(page: Page) {
	await page.clock.install();
	await page.clock.pauseAt(Date.now() + 60_000);
}

for (const scheme of ['dark', 'light'] as const) {
	test(`on a ${scheme} device, the palm and the sand stay hidden while the sea is still on its way, then show with it`, async ({
		page
	}) => {
		test.setTimeout(2 * 60_000);
		await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
		await hold_the_clock(page);
		let release!: () => void;
		const held = new Promise<void>((r) => (release = r));
		await page.route(/ocean-(dark|light)-\d+/, async (route) => {
			const answer = await route.fetch();
			await held;
			await route.fulfill({ response: answer });
		});
		await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
		const look = page.locator(`.isle .look.${scheme}`);
		const shown = () => look.evaluate((el) => getComputedStyle(el).opacity);
		await expect(page.locator(`.isle .look.${scheme} .base`)).toHaveJSProperty('complete', true);
		await page.waitForTimeout(300);
		expect(await shown(), 'the island waits for the sea').toBe('0');
		release();
		await expect.poll(shown, { message: 'the island shows once the sea is in' }).toBe('1');
	});

	test(`on a ${scheme} device, a sea that never comes still lets the island show four seconds after its script runs`, async ({
		page
	}) => {
		test.setTimeout(2 * 60_000);
		await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
		await hold_the_clock(page);
		await page.route(/ocean-(dark|light)-\d+/, () => {});
		await page.goto(`${base}/`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
		const look = page.locator(`.isle .look.${scheme}`);
		const shown = () => look.evaluate((el) => getComputedStyle(el).opacity);
		await expect(page.locator(`.isle .look.${scheme} .base`)).toHaveJSProperty('complete', true);
		await page.clock.fastForward(3_900);
		expect(await shown(), 'the island still waits just before the deadline').toBe('0');
		await page.clock.fastForward(200);
		await expect.poll(shown, { message: 'the island shows at the deadline' }).toBe('1');
	});
}
