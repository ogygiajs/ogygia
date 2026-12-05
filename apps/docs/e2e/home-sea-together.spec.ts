/**
 * The homepage's island shows all at once: the sea, the sand and trunk, the fronds and the moon wait
 * for each other and fade in together, so no piece pops in after the rest (docs app).
 *
 *   pnpm turbo run e2e --filter=docs
 *
 * Self-booting: the docs app's `vite dev` comes up in `beforeAll` and is torn down after.
 */
import { test, expect, REPO as root } from '@ogygia/tooling/e2e';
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

for (const scheme of ['dark', 'light'] as const) {
	test(`on a ${scheme} device, the palm and the sand stay hidden while the sea is still on its way, then show with it`, async ({
		page
	}) => {
		test.setTimeout(2 * 60_000);
		await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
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
}
