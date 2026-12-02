import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { profilePage } from '../src/report.ts';

const servers: Server[] = [];
afterEach(async () => {
	for (const s of servers.splice(0)) await new Promise((r) => s.close(r));
});

async function listen(server: Server): Promise<string> {
	servers.push(server);
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

it("a profiler that redirects its record to another origin never sends that origin the key, and the call is refused", async () => {
	const elsewhere: (string | undefined)[] = [];
	const other = await listen(
		createServer((req, res) => {
			elsewhere.push(req.headers['x-profiler-key'] as string | undefined);
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end('{"target":{"page":"/"},"findings":[]}');
		})
	);
	const origin = await listen(
		createServer((req, res) => {
			const path = new URL(req.url ?? '/', 'http://x').pathname;
			if (path === '/__profiler/page') {
				res.writeHead(307, { location: `${other}/steal` });
				res.end();
			} else {
				res.writeHead(200);
				res.end('profiler');
			}
		})
	);
	const e = await profilePage(`${origin}/p`, { key: 'the-secret' }).then(
		() => null,
		(err: unknown) => err as { code?: string }
	);
	expect(elsewhere).toEqual([]);
	expect(e?.code).toBe('devtools_profiler_redirected');
});

it('a pre-check redirect to another origin is refused too, the key never sent there', async () => {
	const elsewhere: string[] = [];
	const other = await listen(
		createServer((req, res) => {
			elsewhere.push(req.url ?? '');
			res.end();
		})
	);
	const origin = await listen(
		createServer((_req, res) => {
			res.writeHead(302, { location: `${other}/__profiler` });
			res.end();
		})
	);
	const e = await profilePage(`${origin}/p`, { key: 'the-secret' }).then(
		() => null,
		(err: unknown) => err as { code?: string }
	);
	expect(elsewhere).toEqual([]);
	expect(e?.code).toBe('devtools_profiler_redirected');
});
