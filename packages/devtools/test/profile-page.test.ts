import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { profilePage } from '../src/report.ts';

let server: Server | null = null;
afterEach(async () => {
	const s = server;
	server = null;
	if (s) await new Promise((r) => s.close(r));
});

async function profiler_at(
	handler: (req: IncomingMessage, res: ServerResponse, url: URL) => void
): Promise<string> {
	server = createServer((req, res) => handler(req, res, new URL(req.url ?? '/', 'http://x')));
	await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
	return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

const refusal = (p: Promise<unknown>) =>
	p.then(
		() => null,
		(e: unknown) => e as { code?: string; message: string }
	);

describe('profilePage', () => {
	it('records the page with its runs and key, and makes the report links full URLs', async () => {
		const asked: { path: string; key?: string; method?: string }[] = [];
		const origin = await profiler_at((req, res, url) => {
			asked.push({
				path: url.pathname + url.search,
				key: req.headers['x-profiler-key'] as string | undefined,
				method: req.method
			});
			if (url.pathname === '/__profiler/page') {
				res.writeHead(200, { 'content-type': 'application/json' });
				res.end(
					JSON.stringify({
						target: { page: '/p?q=1', runs: [10] },
						findings: [],
						links: { html: '/__profiler/r/a', json: '/__profiler/r/a.json', other: 'x' }
					})
				);
			} else {
				res.writeHead(200);
				res.end('profiler');
			}
		});
		const report = await profilePage(`${origin}/p?q=1`, { runs: 99, key: 'k' });
		expect(asked).toEqual([
			{ path: '/__profiler', key: 'k', method: 'GET' },
			{ path: '/__profiler/page?p=%2Fp%3Fq%3D1&format=json&runs=50', key: 'k', method: 'POST' }
		]);
		expect((report as { links?: unknown }).links).toEqual({
			html: `${origin}/__profiler/r/a`,
			json: `${origin}/__profiler/r/a.json`,
			other: 'x'
		});
	});

	it('a profiler that is not mounted is refused before anything is recorded', async () => {
		const asked: string[] = [];
		const origin = await profiler_at((_req, res, url) => {
			asked.push(url.pathname);
			res.writeHead(404);
			res.end();
		});
		const e = await refusal(profilePage(`${origin}/p`, { key: '', base: '/prof/' }));
		expect(e?.code).toBe('devtools_profiler_not_mounted');
		expect(asked).toEqual(['/prof']);
	});

	it('a profiler that does not answer in time is a timeout, and the request is let go', async () => {
		let closed = false;
		const origin = await profiler_at((req) => {
			req.on('close', () => (closed = true));
		});
		const e = await refusal(profilePage(`${origin}/p`, { key: '', timeout: 50 }));
		expect(e?.code).toBe('devtools_profiler_timeout');
		await expect.poll(() => closed).toBe(true);
	});

	it("the caller's abort ends the call with the caller's reason, not a timeout", async () => {
		const origin = await profiler_at(() => {});
		const ac = new AbortController();
		const call = refusal(profilePage(`${origin}/p`, { key: '', signal: ac.signal }));
		setTimeout(() => ac.abort(new Error('stopped')), 20);
		expect((await call)?.message).toBe('stopped');
	});
});
