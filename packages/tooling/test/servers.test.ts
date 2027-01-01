// The e2e harness's `spawn_server`: real child processes on real ports. A spec kills its server and
// the next spec starts one on the same port, so `kill()` must end the server (not just signal it),
// and a port someone else holds must fail the spawn, naming the port, instead of being shared.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as create_http, type Server } from 'node:http';
import { connect, createServer as create_net } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { spawn_server, type SpawnedServer } from '../src/e2e/servers.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/http-server.ts', import.meta.url));
const CWD = fileURLToPath(new URL('.', import.meta.url));

const apps: string[] = [];
/** A fresh app folder whose stand-in Kit's `sync` writes its tsconfig into the folder its
 *  svelte.config names (`.svelte-kit` unless the e2e env moves it). */
function kit_app(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), 'e2e-server-app-')));
	apps.push(dir);
	mkdirSync(join(dir, 'node_modules/@sveltejs/kit'), { recursive: true });
	writeFileSync(
		join(dir, 'node_modules/@sveltejs/kit/svelte-kit.js'),
		"const fs = require('node:fs'); const out = process.env.OGYGIA_E2E_OUT_DIR || '.svelte-kit'; if (process.argv[2] === 'sync') { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(out + '/tsconfig.json', '{}'); }"
	);
	return dir;
}

const args = (opts: Record<string, string | number>) => [
	FIXTURE,
	...Object.entries(opts).map(([k, v]) => `${k}=${v}`)
];

/** A port nothing listens on right now. */
async function free_port(): Promise<number> {
	const probe = create_net();
	await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
	const { port } = probe.address() as { port: number };
	await new Promise((r) => probe.close(r));
	return port;
}

/** Nothing accepts a connection on the port. */
function refused(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = connect(port, '127.0.0.1');
		socket.once('connect', () => {
			socket.destroy();
			resolve(false);
		});
		socket.once('error', () => resolve(true));
	});
}

const spawned: SpawnedServer[] = [];
const strangers: Server[] = [];
afterEach(async () => {
	for (const s of spawned.splice(0)) await s.kill();
	for (const s of strangers.splice(0)) await new Promise((r) => s.close(r));
	for (const d of apps.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('spawn_server', () => {
	it('kill() resolves once the server is gone: the port is free right after', async () => {
		const port = await free_port();
		const server = await spawn_server({
			cmd: process.execPath,
			args: args({ port, id: 'a', exit_delay: 1500 }),
			cwd: CWD,
			app: null,
			url: `http://127.0.0.1:${port}/`
		});
		spawned.push(server);
		await server.kill();
		expect(await refused(port)).toBe(true);
	}, 30_000);

	it('a server that ignores SIGTERM is killed after the grace time', async () => {
		const port = await free_port();
		const server = await spawn_server({
			cmd: process.execPath,
			args: args({ port, id: 'a', exit_delay: 'never', life: 60_000 }),
			cwd: CWD,
			app: null,
			url: `http://127.0.0.1:${port}/`
		});
		spawned.push(server);
		await server.kill();
		expect(await refused(port)).toBe(true);
	}, 30_000);

	it('a port someone else keeps holding fails the spawn, naming the port', async () => {
		const port = await free_port();
		const stranger = create_http((_req, res) => res.end('stranger'));
		await new Promise<void>((r) => stranger.listen(port, '127.0.0.1', r));
		strangers.push(stranger);
		const spawning = spawn_server({
			cmd: process.execPath,
			args: args({ port, id: 'a' }),
			cwd: CWD,
			app: null,
			url: `http://127.0.0.1:${port}/`
		}).then((server) => {
			spawned.push(server);
			return `spawned onto the busy port (pid ${server.child.pid})`;
		});
		await expect(spawning).rejects.toThrow(`port ${port}`);
	}, 30_000);

	it("a Kit app started from source finds the tsconfig it extends in a fresh checkout: the app's .svelte-kit is synced before it starts", async () => {
		const port = await free_port();
		const app = kit_app();
		const server = await spawn_server({
			cmd: process.execPath,
			args: args({ port, id: 'a', needs: '.svelte-kit/tsconfig.json' }),
			cwd: app,
			app,
			url: `http://127.0.0.1:${port}/`
		});
		spawned.push(server);
		const res = await fetch(`http://127.0.0.1:${port}/`);
		expect(res.status).toBe(200);
		expect(existsSync(join(app, '.svelte-kit/tsconfig.json'))).toBe(true);
	}, 30_000);

	it('a server that answers 500 is never up: the boot fails, with what the server said', async () => {
		const port = await free_port();
		const spawning = spawn_server({
			cmd: process.execPath,
			args: args({ port, id: 'a', needs: 'nowhere/tsconfig.json' }),
			cwd: CWD,
			app: null,
			url: `http://127.0.0.1:${port}/`,
			timeout_ms: 3000
		}).then((server) => {
			spawned.push(server);
			return 'counted a 500 as up';
		});
		await expect(spawning).rejects.toThrow(/never came up[\s\S]*missing nowhere\/tsconfig\.json/);
	}, 30_000);

	it('a server that exits before it answers fails the boot, saying how it exited and what it said', async () => {
		const port = await free_port();
		const spawning = spawn_server({
			cmd: process.execPath,
			args: ['-e', "console.log('no config here'); process.exit(3)"],
			cwd: CWD,
			app: null,
			url: `http://127.0.0.1:${port}/`,
			timeout_ms: 10_000
		}).then((server) => {
			spawned.push(server);
			return 'counted a dead server as up';
		});
		await expect(spawning).rejects.toThrow(/exited early[\s\S]*code 3[\s\S]*no config here/);
	}, 30_000);

	it('a 404 still means up: the server answers, the path is only not there', async () => {
		const port = await free_port();
		const server = await spawn_server({
			cmd: process.execPath,
			args: args({ port, id: 'a', status: 404 }),
			cwd: CWD,
			app: null,
			url: `http://127.0.0.1:${port}/`
		});
		spawned.push(server);
		expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(404);
	}, 30_000);
});
