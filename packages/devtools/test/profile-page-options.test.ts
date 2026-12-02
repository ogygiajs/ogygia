import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { profilePage } from '../src/report.ts';

const servers: Server[] = [];
afterEach(async () => {
	vi.restoreAllMocks();
	for (const s of servers.splice(0)) await new Promise((r) => s.close(r));
});

async function listen(server: Server): Promise<number> {
	servers.push(server);
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	return (server.address() as AddressInfo).port;
}

const refused = (p: Promise<unknown>) =>
	p.then(
		() => null,
		(err: unknown) => err as { code?: string; message?: string }
	);

it('a base that names a port sends nothing, and no key, to the server on that port', async () => {
	const seen: (string | undefined)[] = [];
	const port = await listen(
		createServer((req, res) => {
			seen.push(req.headers['x-profiler-key'] as string | undefined);
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end('{"target":{"page":"/"},"findings":[]}');
		})
	);
	const e = await refused(
		profilePage('http://127.0.0.1/p', { base: `:${port}/x`, key: 'the-secret' })
	);
	expect(seen).toEqual([]);
	expect(e?.code).toBe('devtools_profiler_bad_option');
});

it('a base that extends the host name sends nothing to that other host', async () => {
	const asked: string[] = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
		asked.push(String(input instanceof Request ? input.url : input));
		return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
	});
	const e = await refused(
		profilePage('http://example.com/p', { base: '.evil.example/x', key: 'the-secret' })
	);
	expect(asked).toEqual([]);
	expect(e?.code).toBe('devtools_profiler_bad_option');
});

it('runs or a timeout that is not a finite number is refused before any request', async () => {
	const fetch = vi.spyOn(globalThis, 'fetch');
	expect((await refused(profilePage('http://example.com/p', { runs: Number.NaN })))?.code).toBe(
		'devtools_profiler_bad_option'
	);
	expect(
		(await refused(profilePage('http://example.com/p', { timeout: Number.POSITIVE_INFINITY })))
			?.code
	).toBe('devtools_profiler_bad_option');
	expect(fetch).not.toHaveBeenCalled();
});

it('a timeout past what a timer holds waits for the answer instead of ending at once', async () => {
	const port = await listen(
		createServer((req, res) => {
			const path = new URL(req.url ?? '/', 'http://x').pathname;
			setTimeout(() => {
				if (path === '/__profiler/page') {
					res.writeHead(200, { 'content-type': 'application/json' });
					res.end('{"target":{"page":"/p"},"findings":[]}');
				} else {
					res.writeHead(200);
					res.end('profiler');
				}
			}, 30);
		})
	);
	const report = await profilePage(`http://127.0.0.1:${port}/p`, { timeout: 2 ** 40 });
	expect(report).toMatchObject({ target: { page: '/p' } });
});

it("an answer that is not JSON quotes the server's words in the message, never in the link", async () => {
	const port = await listen(
		createServer((req, res) => {
			const path = new URL(req.url ?? '/', 'http://x').pathname;
			if (path === '/__profiler/page') {
				res.writeHead(500, { 'content-type': 'text/html' });
				res.end('<p>internal token abc123 leaked</p>');
			} else {
				res.writeHead(200);
				res.end('profiler');
			}
		})
	);
	const e = await refused(profilePage(`http://127.0.0.1:${port}/p`));
	expect(e?.code).toBe('devtools_profiler_not_json');
	const [text, link] = (e?.message ?? '').split('\n');
	expect(text).toContain('internal token abc123 leaked');
	expect(link).toMatch(/^https:\/\/ogygiajs\.dev\/e\/devtools_profiler_not_json/);
	expect(link).not.toContain('abc123');
});
