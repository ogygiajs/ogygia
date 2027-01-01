import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { spawn_server, port, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';

const KEY = 'e2e-node-env-profiler-key';
const app = fileURLToPath(new URL('./app', import.meta.url));
const OUT = '.lab-node-env';
const servers: SpawnedServer[] = [];

test.afterAll(async () => {
	for (const s of servers.splice(0)) await s.kill();
	rmSync(join(app, OUT), { recursive: true, force: true });
});

/** A visitor with no key goes to the login; the key opens the profiler; the source peek, a dev
 *  server's only, is closed. */
async function locked(request: APIRequestContext, origin: string): Promise<void> {
	const res = await request.get(`${origin}/__profiler`, { maxRedirects: 0 });
	expect(res.status()).toBeGreaterThanOrEqual(300);
	expect(res.status()).toBeLessThan(400);
	expect(new URL(res.headers().location!, origin).pathname).toBe('/__profiler/login');
	const key = { 'x-profiler-key': KEY };
	const keyed = await request.get(`${origin}/__profiler`, { maxRedirects: 0, headers: key });
	expect(keyed.status()).toBe(200);
	const peek = await request.get(
		`${origin}/__profiler/source?p=${encodeURIComponent(join(app, 'svelte.config.js'))}&l=1`,
		{ headers: key }
	);
	expect(peek.status()).toBe(404);
}

test('a production build started with NODE_ENV=development keeps the profiler locked (#2694)', async ({
	request
}) => {
	const at = port(3110);
	const origin = `http://localhost:${at}`;
	servers.push(
		await spawn_server({
			cmd: 'node',
			args: ['node_modules/vite/bin/vite.js', 'preview', '--port', String(at), '--strictPort'],
			cwd: app,
			app: null,
			env: { ORIGIN: origin, NODE_ENV: 'development', OGYGIA_PROFILER_SECRET: KEY },
			url: `${origin}/robots.txt`
		})
	);
	await locked(request, origin);
});

test('a build made with NODE_ENV=development is no dev server: the profiler stays locked (#2697)', async ({
	request
}) => {
	test.setTimeout(300_000);
	rmSync(join(app, OUT), { recursive: true, force: true });
	const built = spawnSync('node', ['node_modules/vite/bin/vite.js', 'build'], {
		cwd: app,
		env: { ...process.env, LAB_OUT: OUT, NODE_ENV: 'development' },
		stdio: 'inherit'
	});
	expect(built.status).toBe(0);
	const at = port(3111);
	const origin = `http://127.0.0.1:${at}`;
	servers.push(
		await spawn_server({
			cmd: 'node',
			args: [join(OUT, 'build')],
			cwd: app,
			app: null,
			env: {
				PORT: String(at),
				HOST: '127.0.0.1',
				ORIGIN: origin,
				NODE_ENV: 'development',
				OGYGIA_PROFILER_SECRET: KEY
			},
			url: `${origin}/robots.txt`
		})
	);
	await locked(request, origin);
});
