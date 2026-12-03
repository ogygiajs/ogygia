// A region on a csr=false page whose island imports Kit 2's `$env/dynamic/public` hydrates and reads
// the value the server has, built and in dev (#2211).
//
//   pnpm exec playwright test kit-dynamic-public-env
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect, REPO as repo } from '@ogygia/tooling/e2e';
import { spawn_server, port, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';
import { PUBLIC_OG_REGION } from './_public-env.ts';

const palaestra = fileURLToPath(new URL('..', import.meta.url));

async function expect_region_reads_env(page: Page, url: string): Promise<void> {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	await page.goto(url);
	await expect(page.locator('ogygia-region[data-hydrated]')).toHaveCount(1, { timeout: 60_000 });
	await expect(page.locator('[data-env-region]')).toHaveText(PUBLIC_OG_REGION);
	await page.locator('[data-env-bump]').click();
	await expect(page.locator('[data-env-bump]')).toHaveText('1');
	expect(errors).toEqual([]);
}

test.describe("Kit 2's $env/dynamic/public in a region on a csr=false page", () => {
	test('built: the region hydrates and reads the served value', async ({ page }) => {
		await expect_region_reads_env(page, '/env-dynamic-public');
	});

	test.describe('dev', () => {
		const PORT = port(3093);
		const base = `http://127.0.0.1:${PORT}`;
		let srv: SpawnedServer | null = null;

		test.beforeAll(async () => {
			srv = await spawn_server({
				cmd: 'pnpm',
				args: [
					'--dir',
					palaestra,
					'dev',
					'--port',
					String(PORT),
					'--strictPort',
					'--host',
					'127.0.0.1'
				],
				cwd: repo,
				app: palaestra,
				url: `${base}/env-dynamic-public`,
				env: { PUBLIC_OG_REGION },
				timeout_ms: 120_000
			});
		});

		test.afterAll(async () => {
			await srv?.kill();
		});

		test('the region hydrates and reads the served value', async ({ page }) => {
			test.setTimeout(120_000);
			await expect_region_reads_env(page, `${base}/env-dynamic-public`);
		});
	});
});
