// AN OWNER'S HEADERS on the answer path (server/request-model.ts `answer`): core asks each owner
// for its headers once per answer, with the varies of its own the answer read, on every answer
// path (Kit's render, a plugin's request- or page-stage answer such as a page store's hit, a
// personal answer), and appends them after the verdict. A header core writes is never an owner's.
import { describe, expect, it, vi } from 'vitest';
import type { ServerApp } from '../src/plugin/index.ts';
import type { VaryOwner } from '../src/plugin/vary.ts';

vi.mock('$app/env', () => ({ building: false, browser: false, dev: false, version: 'test' }));

const { handle } = await import('../src/hooks.ts');
const { ownerHandle } = await import('../src/plugin/owners.ts');

const event_for = (path: string) => {
	const url = new URL(path, 'https://app.test');
	return {
		url,
		request: new Request(url, { headers: { t: 'a' } }),
		getClientAddress: () => '203.0.113.7',
		cookies: { get: () => undefined, set() {}, delete() {} },
		route: { id: path },
		params: {},
		isDataRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {}
	};
};
type Event = ReturnType<typeof event_for>;

/** An owner keying `t:<name>` on the `t` header, whose headers name the varies of its own it is
 *  given, counted per request. */
function counting_owner(more: Partial<VaryOwner> = {}) {
	let wired: ServerApp<unknown> | undefined;
	const calls = new Map<Request, number>();
	const owner = {
		prefix: 't:',
		recompute: (request: Request) => request.headers.get('t') ?? '',
		carrier: () => ({ edge: [{ header: 't' }] }),
		headers(request: Request, varies: ReadonlyMap<string, string | null>) {
			calls.set(request, (calls.get(request) ?? 0) + 1);
			const list = [...varies].map(([n, v]) => `${n}=${v ?? '?'}`).join(', ');
			return { 'x-t': list === '' ? 'none' : list };
		},
		wire(app: ServerApp<unknown>) {
			wired = app;
		},
		...more
	} as VaryOwner;
	return { owner, app: () => wired!, calls };
}

/** A page store stand-in: answers `/hit` at the page stage (a stored copy) and `/early` at the
 *  request stage. */
const store = {
	request: (ctx: { event: { url: URL } }) =>
		ctx.event.url.pathname === '/early' ? new Response('early') : undefined,
	page: (ctx: { event: { url: URL; request: Request } }) =>
		ctx.event.url.pathname === '/hit' ? new Response('stored copy') : undefined
};

async function serve(
	h: ReturnType<typeof handle>,
	path: string,
	render: (event: Event) => void = () => {},
	headers: Record<string, string> = { 'cache-control': 'public, max-age=60' }
): Promise<{ res: Response; event: Event }> {
	const event = event_for(path);
	const res = await h({
		event: event as never,
		resolve: async () => {
			render(event);
			return new Response('{}', { headers: { 'content-type': 'application/json', ...headers } });
		}
	});
	await res.text();
	return { res, event };
}

describe("an owner's headers", () => {
	it('an answer that read no vary carries the owner header, asked once', async () => {
		const { owner, calls } = counting_owner();
		const h = handle({ vary: { owners: [ownerHandle(owner)] } });
		const { res, event } = await serve(h, '/none');
		expect(res.headers.get('x-t')).toBe('none');
		expect(calls.get(event.request)).toBe(1);
	});

	it('a keyed answer carries the owner header naming its read, asked once', async () => {
		const { owner, app, calls } = counting_owner();
		const h = handle({ vary: { owners: [ownerHandle(owner)] } });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { res, event } = await serve(h, '/keyed', (e) => app().vary(e.request, 't:x', 'a'));
		warn.mockRestore();
		expect(res.headers.get('x-t')).toBe('t:x=a');
		expect(res.headers.get('cache-control')).toBe('private, max-age=0');
		expect(calls.get(event.request)).toBe(1);
	});

	it('a per-visitor answer the verdict leaves unchanged carries the owner header', async () => {
		const { owner, app, calls } = counting_owner();
		const h = handle({ vary: { owners: [ownerHandle(owner)] } });
		const { res, event } = await serve(h, '/pv', (e) => app().vary(e.request, 't:x'));
		expect(res.headers.get('x-t')).toBe('t:x=?');
		expect(res.headers.get('cache-control')).toBe('public, max-age=60');
		expect(calls.get(event.request)).toBe(1);
	});

	it('a personal answer (a minted browser id) carries the owner header', async () => {
		const { owner, app, calls } = counting_owner();
		const h = handle({ vary: { owners: [ownerHandle(owner)] } });
		const { res, event } = await serve(h, '/mint', (e) => {
			app().browserId(e.request);
		});
		expect(res.headers.get('cache-control')).toBe('private, no-store');
		expect(res.headers.get('x-t')).toBe('none');
		expect(calls.get(event.request)).toBe(1);
	});

	it("a page store's hit at the page stage carries the owner header", async () => {
		const { owner, calls } = counting_owner();
		const h = handle({ vary: { owners: [ownerHandle(owner)] }, postrender: store as never });
		const { res, event } = await serve(h, '/hit');
		expect(res.headers.get('x-t')).toBe('none');
		expect(calls.get(event.request)).toBe(1);
	});

	it("a plugin's request-stage answer carries the owner header", async () => {
		const { owner, calls } = counting_owner();
		const h = handle({ vary: { owners: [ownerHandle(owner)] }, postrender: store as never });
		const { res, event } = await serve(h, '/early');
		expect(res.headers.get('x-t')).toBe('none');
		expect(calls.get(event.request)).toBe(1);
	});

	it("an immutable answer is rebuilt to carry the owner's header", async () => {
		const { owner } = counting_owner();
		const h = handle({ vary: { owners: [ownerHandle(owner)] } });
		const event = event_for('/immutable');
		const res = await h({
			event: event as never,
			resolve: async () => Response.redirect('https://app.test/elsewhere', 302)
		});
		expect(res.status).toBe(302);
		expect(res.headers.get('x-t')).toBe('none');
	});

	it("an owner's header joins the answer's own (Server-Timing accumulates)", async () => {
		const { owner } = counting_owner({
			headers: () => ({ 'server-timing': 'flags;dur=3' })
		});
		const h = handle({ vary: { owners: [ownerHandle(owner)] } });
		const { res } = await serve(h, '/timing', undefined, { 'server-timing': 'app;dur=1' });
		expect(res.headers.get('server-timing')).toBe('app;dur=1, flags;dur=3');
	});

	it('a header core writes (cache-control, set-cookie, vary) is refused and said', async () => {
		const { owner } = counting_owner({
			headers: () => ({ 'cache-control': 'public, s-maxage=9', 'x-ok': '1' })
		});
		const h = handle({ vary: { owners: [ownerHandle(owner)] } });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { res } = await serve(h, '/refused');
		const said = warn.mock.calls.map((c) => String(c[0]));
		warn.mockRestore();
		expect(res.headers.get('cache-control')).toBe('public, max-age=60');
		expect(res.headers.get('x-ok')).toBe('1');
		expect(said.some((s) => s.includes('plugin_hook_failed') && s.includes('t: headers'))).toBe(
			true
		);
	});

	it('an owner whose headers hook throws is said, and the answer goes out without its headers', async () => {
		const { owner } = counting_owner({
			headers: () => {
				throw new Error('boom');
			}
		});
		const h = handle({ vary: { owners: [ownerHandle(owner)] } });
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { res } = await serve(h, '/throws');
		const said = warn.mock.calls.map((c) => String(c[0]));
		warn.mockRestore();
		expect(res.headers.get('cache-control')).toBe('public, max-age=60');
		expect(said.some((s) => s.includes('plugin_hook_failed') && s.includes('t: headers'))).toBe(
			true
		);
	});

	it('an owner without the hook leaves the answer as it was', async () => {
		const { owner } = counting_owner({ headers: undefined });
		const h = handle({ vary: { owners: [ownerHandle(owner)] } });
		const { res } = await serve(h, '/plain');
		expect([...res.headers.keys()].sort()).toEqual(['cache-control', 'content-type']);
	});
});
