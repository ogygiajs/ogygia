import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect, REPO as repo } from '@ogygia/tooling/e2e';
import { spawn_server, port, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';
import { PUBLIC_OG_REGION } from './_public-env.ts';

const palaestra = fileURLToPath(new URL('..', import.meta.url));

async function expect_region_reads_env(page: Page, url: string, shown: string): Promise<void> {
	const errors: string[] = [];
	const said: string[] = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	page.on('console', (m) => said.push(m.text()));
	await page.goto(url);
	await expect(page.locator('ogygia-region[data-hydrated]')).toHaveCount(1, { timeout: 60_000 });
	await expect(page.locator('[data-env-region]')).toHaveText(shown);
	await page.locator('[data-env-bump]').click();
	await expect(page.locator('[data-env-bump]')).toHaveText('1');
	expect(errors).toEqual([]);
	expect(said.filter((t) => t.includes('kit_env_'))).toEqual([]);
}

function dev_server(port_number: number, env: Record<string, string | undefined>) {
	const base = `http://127.0.0.1:${port_number}`;
	let srv: SpawnedServer | null = null;
	test.beforeAll(async () => {
		srv = await spawn_server({
			cmd: 'pnpm',
			args: [
				'--dir',
				palaestra,
				'dev',
				'--port',
				String(port_number),
				'--strictPort',
				'--host',
				'127.0.0.1'
			],
			cwd: repo,
			app: palaestra,
			url: `${base}/env-dynamic-public`,
			env,
			timeout_ms: 120_000
		});
	});
	test.afterAll(async () => {
		await srv?.kill();
	});
	return base;
}

test.describe("Kit 2's $env/dynamic/public in a region on a csr=false page (#2211)", () => {
	test('built: the region hydrates and reads the served value, with no warning', async ({
		page
	}) => {
		await expect_region_reads_env(page, '/env-dynamic-public', PUBLIC_OG_REGION);
	});

	test("built: an island in a server island's answer, and one a hover preloaded, read the served value, with no warning", async ({
		page
	}) => {
		const said: string[] = [];
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(String(e)));
		page.on('console', (m) => said.push(m.text()));
		await page.goto('/env-dynamic-public-later');
		await expect(page.locator('[data-env-read="hole"]')).toHaveText(`read: ${PUBLIC_OG_REGION}`, {
			timeout: 20_000
		});
		await page.hover('[data-to-env-load]');
		await page.waitForTimeout(500);
		await page.click('[data-to-env-load]');
		await expect(page.locator('[data-env-read="load"]')).toHaveText(`read: ${PUBLIC_OG_REGION}`, {
			timeout: 20_000
		});
		expect(errors).toEqual([]);
		expect(said.filter((t) => t.includes('kit_env_'))).toEqual([]);
	});

	test.describe('dev, with the variable set', () => {
		const base = dev_server(port(3093), { PUBLIC_OG_REGION });

		test('the region hydrates and reads the served value, with no warning', async ({ page }) => {
			test.setTimeout(120_000);
			await expect_region_reads_env(page, `${base}/env-dynamic-public`, PUBLIC_OG_REGION);
		});
	});

	test.describe('dev, with no public variable set', () => {
		const base = dev_server(port(3094), { PUBLIC_OG_REGION: undefined });

		test("the region hydrates and shows its own default, and says no kit_env_missing: the server's empty env is an answer", async ({
			page
		}) => {
			test.setTimeout(120_000);
			await expect_region_reads_env(page, `${base}/env-dynamic-public`, 'unset');
		});
	});
});
