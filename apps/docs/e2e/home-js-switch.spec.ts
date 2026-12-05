/**
 * The homepage's JS switch on a demo: flipped off, the demo shows its HTML-only copy; flipped back
 * on, the live one. It is plain HTML, so it works before any script runs and with script off (docs app).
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

const shown = (el: Element) => getComputedStyle(el).opacity;

for (const js of [true, false]) {
	test(`with JavaScript ${js ? 'on' : 'off'}, the client island demo's JS switch flips between the live counter and its HTML copy`, async ({
		browser
	}) => {
		test.setTimeout(2 * 60_000);
		const context = await browser.newContext({ javaScriptEnabled: js, reducedMotion: 'reduce' });
		const page = await context.newPage();
		await page.goto(`${base}/`, { timeout: 60_000 });
		const card = page.locator('#mark-one-import figure.demo-block');
		const flip = card.getByRole('switch', { name: 'JavaScript for this demo' });
		const live = card.locator('.preview-live');
		const copy = card.locator('.preview-static');
		await expect(flip).toBeChecked();
		expect(await live.evaluate(shown)).toBe('1');
		expect(await copy.evaluate(shown)).toBe('0');
		await flip.click();
		await expect(flip).not.toBeChecked();
		await expect.poll(() => live.evaluate(shown)).toBe('0');
		await expect.poll(() => copy.evaluate(shown)).toBe('1');
		await flip.click();
		await expect(flip).toBeChecked();
		await expect.poll(() => live.evaluate(shown)).toBe('1');
		await context.close();
	});
}
