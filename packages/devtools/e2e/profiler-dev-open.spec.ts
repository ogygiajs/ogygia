import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { spawn_server, port, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';

const lab = fileURLToPath(new URL('./app', import.meta.url));
const repo = fileURLToPath(new URL('../../..', import.meta.url));
const PORT = port(3112);
const base = `http://127.0.0.1:${PORT}`;
let srv: SpawnedServer | null = null;

test.beforeAll(async () => {
	test.setTimeout(150_000);
	srv = await spawn_server({
		cmd: 'pnpm',
		args: ['--dir', lab, 'dev', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'],
		cwd: repo,
		app: lab,
		env: { ORIGIN: base, LAB_SHORT_SECRET: 'short', LAB_FLAGS_EXTERNAL: '1' },
		url: `${base}/dev-flag`,
		timeout_ms: 120_000
	});
});
test.afterAll(() => srv?.kill());

test('the dev server opens what a build keeps shut: the profiler with no key, ?og-exp from an installed flags Node loads itself, a short secret (#2697)', async ({
	request
}) => {
	const page = await request.get(`${base}/dev-flag`);
	expect(page.status(), 'a short secret is accepted').toBe(200);
	expect(await page.text()).toContain('flag false');
	const forced = await request.get(`${base}/dev-flag?og-exp=probe:on`);
	expect(await forced.text()).toContain('flag true');
	const profiler = await request.get(`${base}/__profiler`, { maxRedirects: 0 });
	expect(profiler.status(), 'no login on the dev server').toBe(200);
});
