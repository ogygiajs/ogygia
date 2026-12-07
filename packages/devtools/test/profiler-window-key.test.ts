// A WINDOW ID IS SIGNED WITH THE PROFILER'S SECRET. A request that carries one (`x-og-window`) is
// written to the shared store as part of that window. A production profiler with no secret has no
// key to check one with: it takes none (the fixed dev key is for dev only).
import { createHmac } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { profiler } from '../src/profiler/index.ts';
import { MemoryStore } from '../src/profiler/storage/index.ts';
import { window_ids } from '../src/profiler/window-id.ts';

vi.mock('../src/profiler/env.ts', () => ({ detect_dev: () => false }));

const SECRET = 'a-profiler-secret-of-32-bytes-ok';

function event(path: string, headers: Record<string, string>): RequestEvent {
	const url = new URL(`http://localhost${path}`);
	return {
		url,
		request: new Request(url, { headers }),
		route: { id: null },
		cookies: { get: () => undefined, set() {}, delete() {}, getAll: () => [], serialize: () => '' },
		fetch: async () => new Response('ok')
	} as unknown as RequestEvent;
}

it('a production profiler with no secret writes no request under a window id', async () => {
	const store = new MemoryStore();
	const put = vi.spyOn(store, 'putVisit');
	const handle = profiler({ store });
	const nonce = 'n0nce';
	const sig = createHmac('sha256', 'ogygia-dev-window')
		.update(`window:${nonce}`)
		.digest('hex')
		.slice(0, 20);
	await handle({
		event: event('/page', { 'x-og-window': `${nonce}.${sig}` }),
		resolve: async () => new Response('page')
	});
	await new Promise((r) => setTimeout(r, 20));
	expect(put).not.toHaveBeenCalled();
});

it('a window id signed the old way (a bare HMAC of the nonce, no lifetime) is not taken', async () => {
	const secret = SECRET;
	const store = new MemoryStore();
	const put = vi.spyOn(store, 'putVisit');
	const handle = profiler({ store, secret });
	const nonce = 'n0nce';
	const sig = createHmac('sha256', secret).update(`window:${nonce}`).digest('hex').slice(0, 20);
	await handle({
		event: event('/page', { 'x-og-window': `${nonce}.${sig}` }),
		resolve: async () => new Response('page')
	});
	await new Promise((r) => setTimeout(r, 20));
	expect(put).not.toHaveBeenCalled();
});

it('a page request with a correctly signed window id is saved to the store under that window', async () => {
	const store = new MemoryStore();
	const put = vi.spyOn(store, 'putVisit');
	const handle = profiler({ store, secret: SECRET });
	const id = window_ids(SECRET, false, 'profiler:/__profiler')!.mint();
	await handle({
		event: event('/page', { 'x-og-window': id }),
		resolve: async () => new Response('page')
	});
	expect(put).toHaveBeenCalledTimes(1);
	const row = put.mock.calls[0]![0];
	expect(row.page).toBe(`\0window:${id}`);
	expect(JSON.parse(row.visit)).toMatchObject({ method: 'GET', path: '/page', status: 200 });
});
