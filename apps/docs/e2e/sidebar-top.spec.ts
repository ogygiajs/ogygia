/**
 * The sidebar's sticky top row (the section switcher) covers the rows scrolled under it, from the
 * top of the sidebar to the rule below the switcher, with no see-through band (docs app).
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
});
test.afterAll(() => srv?.kill());

for (const scheme of ['light', 'dark'] as const) {
	test(`in ${scheme}, nothing scrolled under the sidebar's top row shows through it`, async ({
		page
	}) => {
		test.setTimeout(2 * 60_000);
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.emulateMedia({ colorScheme: scheme });
		await page.goto(`${base}/docs/start/overview`);
		const side = page.locator('.og-cside');
		await expect(side.locator('.og-cside-brand')).toBeVisible({ timeout: 60_000 });
		for (const scrolled of [0, 40, 133, 400]) {
			const through = await side.evaluate((el, to) => {
				el.scrollTop = to;
				const box = el.getBoundingClientRect();
				const brand = el.querySelector('.og-cside-brand')!.getBoundingClientRect();
				const x = box.left + box.width / 2;
				const hits: string[] = [];
				for (let y = Math.ceil(box.top) + 1; y < brand.bottom - 1; y += 2) {
					const hit = document.elementFromPoint(x, y);
					if (!hit?.closest('.og-cside-brand')) hits.push(`${y}: ${hit?.className}`);
				}
				return { top: Math.round(brand.top - box.top), hits };
			}, scrolled);
			expect(through, `scrolled ${scrolled}px`).toEqual({ top: 0, hits: [] });
		}
	});
}
