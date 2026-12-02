/**
 * Moving to another page from a scrolled sidebar: the rows scrolled out of view stay hidden
 * through the page change, under the header and under the sidebar's sticky top row (docs app).
 *
 *   pnpm turbo run e2e --filter=docs
 *
 * Self-booting: the docs app's `vite dev` comes up in `beforeAll` and is torn down after.
 */
import { test, expect, REPO as root } from '@ogygia/tooling/e2e';
import { port, spawn_server, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';
import sharp from 'sharp';

const PORT = port(5174);
const base = `http://127.0.0.1:${PORT}`;

let srv: SpawnedServer | undefined;

/** How many pixels of two same-size screenshots differ strongly: a row of text, not grain. */
async function strong_diffs(a: Buffer, b: Buffer): Promise<number> {
	const [pa, pb] = await Promise.all(
		[a, b].map((png) => sharp(png).removeAlpha().raw().toBuffer())
	);
	let n = 0;
	for (let i = 0; i < pa.length; i += 3) {
		const d = Math.max(
			Math.abs(pa[i] - pb[i]),
			Math.abs(pa[i + 1] - pb[i + 1]),
			Math.abs(pa[i + 2] - pb[i + 2])
		);
		if (d > 64) n++;
	}
	return n;
}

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
		url: `${base}/docs/start/overview`,
		timeout_ms: 180_000
	});
});
test.afterAll(() => srv?.kill());

test('mid page change, no sidebar row scrolled out of view shows over the header or the sidebar top row', async ({
	page,
	browserName
}) => {
	test.skip(
		browserName === 'webkit',
		"headless WebKit draws a view transition's live new layers blank, so its mid-change picture has no header to compare"
	);
	test.setTimeout(2 * 60_000);
	await page.setViewportSize({ width: 1000, height: 700 });
	await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' });
	await page.addInitScript(() => {
		const w = window as unknown as { __vt_paused?: boolean; __vt_done?: Promise<unknown> };
		const start = document.startViewTransition?.bind(document);
		if (!start) return;
		document.startViewTransition = ((arg: Parameters<typeof start>[0]) => {
			const t = start(arg);
			w.__vt_done = t.finished.catch(() => undefined);
			void t.ready.then(() => {
				for (const a of document.getAnimations()) a.pause();
				w.__vt_paused = true;
			});
			return t;
		}) as typeof start;
	});
	await page.goto(`${base}/docs/data-state/remote-functions`);
	const side = page.locator('.og-cside');
	const brand = side.locator('.og-cside-brand');
	await expect(brand).toBeVisible({ timeout: 60_000 });
	await expect
		.poll(() => side.evaluate((el) => el.scrollTop), {
			message: 'the sidebar opens scrolled to the current page'
		})
		.toBeGreaterThan(200);
	const box = (await brand.boundingBox())!;
	const clip = {
		x: 0,
		y: 0,
		width: Math.ceil(box.x + box.width),
		height: Math.ceil(box.y + box.height)
	};
	const before = await page.screenshot({ clip, animations: 'allow' });

	await side.locator('.og-nav-link', { hasText: 'Page data' }).click();
	await page.waitForFunction(
		() => (window as unknown as { __vt_paused?: boolean }).__vt_paused === true
	);
	await page.mouse.move(clip.width + 200, 600);
	const during = await page.screenshot({ clip, animations: 'allow' });

	await page.evaluate(async () => {
		for (const a of document.getAnimations()) a.finish();
		await (window as unknown as { __vt_done?: Promise<unknown> }).__vt_done;
	});
	await expect(page).toHaveURL(/\/docs\/data-state\/page-data$/);
	const after = await page.screenshot({ clip, animations: 'allow' });

	expect(
		await strong_diffs(before, after),
		'the header and sidebar top row match on both pages'
	).toBeLessThan(40);
	expect(
		await strong_diffs(during, after),
		'the header and sidebar top row look the same mid change'
	).toBeLessThan(40);
});
