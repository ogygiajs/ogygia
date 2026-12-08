import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { spawn_server, port, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';

const PORT = port(3110);
const ORIGIN = `http://localhost:${PORT}`;
const KEY = 'e2e-node-env-profiler-key';
const app = fileURLToPath(new URL('./app', import.meta.url));
let server: SpawnedServer | undefined;

test.afterAll(async () => {
	await server?.kill();
});

test('a production build started with NODE_ENV=development still sends a visitor with no key to the login (#2694)', async ({
	request
}) => {
	server = await spawn_server({
		cmd: 'node',
		args: ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'],
		cwd: app,
		app: null,
		env: { ORIGIN, NODE_ENV: 'development', OGYGIA_PROFILER_SECRET: KEY },
		url: `${ORIGIN}/robots.txt`
	});
	const res = await request.get(`${ORIGIN}/__profiler`, { maxRedirects: 0 });
	expect(res.status()).toBeGreaterThanOrEqual(300);
	expect(res.status()).toBeLessThan(400);
	expect(new URL(res.headers().location!, ORIGIN).pathname).toBe('/__profiler/login');
	const keyed = await request.get(`${ORIGIN}/__profiler`, {
		maxRedirects: 0,
		headers: { 'x-profiler-key': KEY }
	});
	expect(keyed.status()).toBe(200);
});
