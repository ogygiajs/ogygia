/**
 * Which requests may read, store or clear a stored page. Only a real write clears one: a successful
 * form action on the page (a failed one leaves it). A remote function call carries its page's URL,
 * but it is not a write to that page, whatever Kit answers it with. A request that joins a render
 * that proved the page per-visitor is per-visitor too, and a store write that fails is never
 * reported as stored.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { startPlugin } from '@ogygia/core/plugin/testing';
import server, { type PostrenderServerOptions } from '../src/server.ts';
import { install, mark_handled, reset_for_tests } from '../src/registry.ts';
import { MemoryStore } from '../src/memory-store.ts';
import type { PostrenderEntry } from '../src/types.ts';
import { REQUESTS } from '../src/requests.ts';
import { check, dead_fields, table } from '@ogygia/machine/testing';

vi.mock('$app/env', () => ({ building: false, dev: false, version: 'test' }));

const options: PostrenderServerOptions = { ttl: 60, default: true };
const { ctx } = startPlugin(server, { name: '@ogygia/postrender', options });
const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };
const html = (body = '<p>the page</p>') =>
	new Response(`<html><head></head><body>${body}</body></html>`, {
		headers: { 'content-type': 'text/html' }
	});
const stored_page = (): PostrenderEntry => ({
	kind: 'page',
	html: '<p>stored</p>',
	headers: { 'content-type': 'text/html' },
	created: Date.now(),
	build: 'test',
	host: 'x.test'
});

afterEach(() => {
	reset_for_tests();
	vi.restoreAllMocks();
});

/** One request through the plugin: its `page` answer, then its response stage's. */
async function through(
	runtime: ReturnType<typeof install>,
	request: Request,
	extra: Record<string, unknown>,
	answer: () => Response
): Promise<{ page: Response | undefined; out: Response }> {
	const c = ctx(request, { cookies: jar as never, ...extra } as never);
	mark_handled(c.event, runtime);
	const page = (await server.page?.(c)) ?? undefined;
	let out = page ?? answer();
	if (!page) out = (await server.response?.(c, out)) ?? out;
	await server.done?.(c);
	return { page, out };
}

describe('what clears a stored page', () => {
	it('a remote command call that Kit answers 200 never clears the page it was called from', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		await store.put('/p/', stored_page(), { ttl: 60 });
		await through(
			runtime,
			new Request('http://x.test/p/', { method: 'POST' }),
			{ isRemoteRequest: true },
			() => Response.json({ type: 'error', status: 500 })
		);
		expect(await store.get('/p/')).not.toBeNull();
	});

	it('a form action that failed leaves the page; one that succeeded clears it', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		await store.put('/form/', stored_page(), { ttl: 60 });
		const post = () =>
			new Request('http://x.test/form/', {
				method: 'POST',
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
		await through(runtime, post(), {}, () =>
			Response.json({ type: 'failure', status: 400, data: '{}' })
		);
		expect(await store.get('/form/')).not.toBeNull();
		await through(runtime, post(), {}, () =>
			Response.json({ type: 'success', status: 200, data: '{}' })
		);
		expect(await store.get('/form/')).toBeNull();
	});

	it('a form action whose answer does not read as Kit’s clears the page: stale is the worse side', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		await store.put('/odd/', stored_page(), { ttl: 60 });
		await through(
			runtime,
			new Request('http://x.test/odd/', {
				method: 'POST',
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			}),
			{},
			() => new Response('not json', { headers: { 'content-type': 'application/json' } })
		);
		expect(await store.get('/odd/')).toBeNull();
	});

	it('a HEAD or OPTIONS request never clears the page', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		await store.put('/h/', stored_page(), { ttl: 60 });
		for (const method of ['HEAD', 'OPTIONS'])
			await through(runtime, new Request('http://x.test/h/', { method }), {}, () => html());
		expect(await store.get('/h/')).not.toBeNull();
	});
});

describe('what a stored page answers', () => {
	it('a HEAD for the page, with the stored headers and no body', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		await store.put('/hd/', stored_page(), { ttl: 60 });
		const { page } = await through(
			runtime,
			new Request('http://x.test/hd/', { method: 'HEAD' }),
			{},
			() => html()
		);
		expect(page?.status).toBe(200);
		expect(page?.headers.get('x-ogygia-postrender')).toBe('hit');
		expect(page?.headers.get('content-type')).toBe('text/html');
		expect(page?.body).toBeNull();
	});

	it('a HEAD that misses is never stored, and leaves the app’s answer as it was', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		const { page, out } = await through(
			runtime,
			new Request('http://x.test/hm/', { method: 'HEAD' }),
			{},
			() => html()
		);
		expect(page).toBeUndefined();
		expect(out.headers.get('x-ogygia-postrender')).toBeNull();
		expect(out.headers.get('cache-control')).toBeNull();
		expect(await store.get('/hm/')).toBeNull();
	});

	it('never Kit’s data request for the page', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		await store.put('/d/', stored_page(), { ttl: 60 });
		const { page } = await through(
			runtime,
			new Request('http://x.test/d/'),
			{ isDataRequest: true },
			() => Response.json({ type: 'data', nodes: [] })
		);
		expect(page).toBeUndefined();
	});
});

describe('a router fetch rendered as less than the whole document (server delta)', () => {
	async function delta(runtime: ReturnType<typeof install>, path: string) {
		const c = ctx(new Request(`http://x.test${path}`, { headers: { 'x-ogygia-spa': '1' } }), {
			cookies: jar as never
		} as never);
		c.facts.answerForm = true;
		mark_handled(c.event, runtime);
		const page = (await server.page?.(c)) ?? undefined;
		const own = html('<p>the delta</p>');
		const out = page ?? (await server.response?.(c, own)) ?? own;
		await server.done?.(c);
		return { page, out };
	}

	it('is never stored as the page', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		const { page, out } = await delta(runtime, '/sd/');
		expect(page).toBeUndefined();
		expect(out.headers.get('x-ogygia-postrender')).toBeNull();
		expect(await store.get('/sd/')).toBeNull();
	});

	it('is never answered with the stored page', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		await store.put('/sd/', stored_page(), { ttl: 60 });
		const { page } = await delta(runtime, '/sd/');
		expect(page).toBeUndefined();
		expect(await store.get('/sd/')).not.toBeNull();
	});
});

describe('a render that proved the page per-visitor', () => {
	it('the requests that joined it are stamped private, no-store too', async () => {
		const runtime = install({ store: new MemoryStore() });
		const first = ctx(new Request('http://x.test/v/'), { cookies: jar as never } as never);
		mark_handled(first.event, runtime);
		expect(await server.page?.(first)).toBeUndefined();
		const joiner = ctx(new Request('http://x.test/v/'), { cookies: jar as never } as never);
		mark_handled(joiner.event, runtime);
		const joined = server.page?.(joiner);
		await new Promise((r) => setTimeout(r, 0));
		const refused = new Response('<html><head></head><body>x</body></html>', {
			headers: { 'content-type': 'text/html', 'set-cookie': 'a=1' }
		});
		await server.response?.(first, refused);
		await server.done?.(first);
		expect(await joined).toBeUndefined();
		const own = html();
		const out = (await server.response?.(joiner, own)) ?? own;
		await server.done?.(joiner);
		expect(out.headers.get('cache-control')).toBe('private, no-store');
	});
});

describe('the request table', () => {
	it('holds its rules on every row, and every input it lists changes a plan', () => {
		const rows = check(REQUESTS, {
			'only a GET or HEAD for the page’s document is answered from its copy': (r) =>
				!('plan' in r) ||
				!r.plan.serve ||
				((r.input.method === 'get' || r.input.method === 'head') &&
					r.input.kind === 'page' &&
					!r.input.query),
			'only a GET for the page’s document stores or is taught': (r) =>
				!('plan' in r) ||
				(!r.plan.store && !r.plan.teach && !r.plan.storable) ||
				(r.input.method === 'get' && r.input.kind === 'page' && !r.input.query),
			'a HEAD never stores, clears or is stamped': (r) =>
				!('plan' in r) ||
				r.input.method !== 'head' ||
				(!r.plan.store && !r.plan.clears && !r.plan.personal),
			'nothing is served or stored in dev or a prerender': (r) =>
				!('plan' in r) || !(r.input.dev || r.input.building) || (!r.plan.serve && !r.plan.store),
			'only a write to the page clears it': (r) =>
				!('plan' in r) ||
				!r.plan.clears ||
				(r.input.method === 'write' && (r.input.kind === 'page' || r.input.kind === 'answer')),
			'a render with the visitor’s credentials is stored only where the route says so': (r) =>
				!('plan' in r) ||
				!r.plan.store ||
				!r.input.credentials ||
				r.input.route === 'with-credentials',
			'a page served from the store whose render is not stored is the visitor’s own': (r) =>
				!('plan' in r) ||
				r.plan.personal === (r.input.method === 'get' && r.plan.serve && !r.plan.store),
			'a prerender never clears': (r) => !('plan' in r) || !r.input.building || !r.plan.clears,
			'dev is never personal': (r) => !('plan' in r) || !r.input.dev || !r.plan.personal
		});
		expect(rows).toBeGreaterThan(0);
		expect(dead_fields(REQUESTS)).toEqual([]);
	});

	it('every row, as a table a reviewer reads', async () => {
		await expect(table(REQUESTS)).toMatchFileSnapshot('__snapshots__/requests.md');
	});
});

describe('an edge whose headers throw', () => {
	it('never fails the render: the page is stored without that edge’s headers', async () => {
		const store = new MemoryStore();
		const runtime = install({
			store,
			edge: [
				{
					name: 'broken',
					headers: () => {
						throw new Error('no headers');
					},
					purgeUrl: async () => {},
					purgeWhere: async () => {}
				}
			]
		});
		const { out } = await through(runtime, new Request('http://x.test/e/'), {}, () => html());
		expect(out.headers.get('x-ogygia-postrender')).toBe('stored');
		expect(out.headers.get('cache-control')).toBe('public, s-maxage=60');
	});
});

describe('a page with a nonce in its content-security-policy', () => {
	it('is not stored: one visitor’s nonce would be every visitor’s', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		const { out } = await through(runtime, new Request('http://x.test/csp/'), {}, () => {
			const res = html();
			res.headers.set('content-security-policy', "script-src 'self' 'nonce-abc123'");
			return res;
		});
		expect(out.headers.get('x-ogygia-postrender')).toBeNull();
		expect(await store.get('/csp/')).toBeNull();
	});

	it('a hash-based policy is stored, and kept on the stored copy', async () => {
		const runtime = install({ store: new MemoryStore() });
		const csp = "script-src 'self' 'sha256-abc='";
		const answer = () => {
			const res = html();
			res.headers.set('content-security-policy', csp);
			return res;
		};
		await through(runtime, new Request('http://x.test/hash/'), {}, answer);
		const { page } = await through(runtime, new Request('http://x.test/hash/'), {}, answer);
		expect(page?.headers.get('content-security-policy')).toBe(csp);
	});
});

describe('a store write that fails', () => {
	it('is not reported as stored', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		store.put = async () => {
			throw new Error('write refused');
		};
		const runtime = install({ store });
		const { out } = await through(runtime, new Request('http://x.test/w/'), {}, () => html());
		expect(out.headers.get('x-ogygia-postrender')).not.toBe('stored');
		expect(out.headers.get('cache-control')).toBe('private, no-store');
	});
});
