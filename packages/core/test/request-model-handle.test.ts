// THE ANSWER PATH through the handle (hooks.ts `owned()`, server/request-model.ts `answer`): every
// answer passes it once; an app that gives none of the request model's options gets its answer as
// it was; persist lines, then the verdict.
import { describe, expect, it, vi } from 'vitest';
import type { ServerApp } from '../src/plugin/index.ts';
import type { VaryOwner } from '../src/plugin/vary.ts';

vi.mock('$app/env', () => ({ building: false, browser: false, dev: false, version: 'test' }));

const { handle } = await import('../src/hooks.ts');
const { ownerHandle } = await import('../src/plugin/owners.ts');
const { facts_of } = await import('../src/plugin/facts.ts');
const { vidLine } = await import('../src/edge-cookie.ts');

const event_for = (path = '/p', headers: Record<string, string> = {}) => {
	const url = new URL(path, 'https://app.test');
	return {
		url,
		request: new Request(url, { headers }),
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
type Options = Parameters<typeof handle>[0];

/** One request through a handle made with `options`: `render` runs where Kit would render. */
async function serve(
	options: Options,
	render: (event: Event) => void = () => {},
	headers: Record<string, string> = { 'cache-control': 'public, max-age=60, s-maxage=600' },
	event = event_for()
): Promise<Response> {
	const response = await handle(options)({
		event: event as never,
		resolve: async () => {
			render(event);
			return new Response('{}', { headers: { 'content-type': 'application/json', ...headers } });
		}
	});
	await response.text();
	return response;
}

/** A plugin owner that keys `t:<name>` on the `t` header, recorded with the app it was wired with. */
function header_owner(): { owner: VaryOwner; app: () => ServerApp<unknown> } {
	let wired: ServerApp<unknown> | undefined;
	const owner: VaryOwner = {
		prefix: 't:',
		recompute: (request) => request.headers.get('t') ?? '',
		carrier: () => ({ edge: [{ header: 't' }] }),
		wire(app) {
			wired = app;
		}
	};
	return { owner, app: () => wired! };
}

describe('the answer path', () => {
	it('an app that gives none of the new options gets every header as it set them', async () => {
		const res = await serve({}, (event) => {
			// (a vary noted with a value counts for nothing without an owner that recomputes it)
			facts_of(event.request).reads.vary('t:x', '1');
		});
		expect(res.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=600');
		expect(res.headers.has('set-cookie')).toBe(false);
		expect(res.headers.has('vary')).toBe(false);
		expect(res.headers.has('og-vary')).toBe(false);
	});

	it('an answer records its status in the facts', async () => {
		const event = event_for();
		await serve({}, undefined, undefined, event);
		expect(facts_of(event.request).status).toBe(200);
	});

	it('a keyed answer no edge proved is private, with Vary naming the header it was read from', async () => {
		const { owner, app } = header_owner();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const res = await serve({ vary: { owners: [ownerHandle(owner)] } }, (event) =>
			app().vary(event.request, 't:x', 'a')
		);
		warn.mockRestore();
		expect(res.headers.get('cache-control')).toBe('private, max-age=0');
		expect(res.headers.get('vary')).toBe('t');
	});

	it('a page that reads no vary keeps its headers when the app opted in', async () => {
		const { owner } = header_owner();
		const res = await serve({ vary: { owners: [ownerHandle(owner)] } });
		expect(res.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=600');
	});

	it("a minted browser id is persisted once, with vidLine's bytes, and the answer is private, no-store", async () => {
		const { owner, app } = header_owner();
		let id = '';
		const res = await serve({ vary: { owners: [ownerHandle(owner)] } }, (event) => {
			id = app().browserId(event.request)!;
		});
		expect(res.headers.get('set-cookie')).toBe(vidLine(id, 400));
		expect(res.headers.get('cache-control')).toBe('private, no-store');
	});

	it('an app with no plugin asking for a browser id sends no new cookie', async () => {
		const res = await serve({ visitor: () => ({ sub: 'u' }), vid: { days: 30 } });
		expect(res.headers.has('set-cookie')).toBe(false);
	});

	it('a browser id minted after the answer left is said (state_after_answer), never dropped silently', async () => {
		const { owner, app } = header_owner();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const event = event_for('/late');
		const res = await serve(
			{ vary: { owners: [ownerHandle(owner)] } },
			undefined,
			undefined,
			event
		);
		expect(res.headers.has('set-cookie')).toBe(false);
		app().browserId(event.request);
		expect(warn.mock.calls.some((c) => String(c[0]).includes('state_after_answer'))).toBe(true);
		warn.mockRestore();
	});

	it("an owner's persist that throws is said, and the answer goes out without its line", async () => {
		const { owner } = header_owner();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const res = await serve({
			vary: {
				owners: [
					ownerHandle({
						...owner,
						persist: () => {
							throw new Error('down');
						}
					})
				]
			}
		});
		const said = warn.mock.calls.map((c) => String(c[0]));
		warn.mockRestore();
		expect(res.status).toBe(200);
		expect(res.headers.has('set-cookie')).toBe(false);
		expect(said.some((s) => s.includes('plugin_hook_failed') && s.includes('t: persist'))).toBe(
			true
		);
	});

	it("an owner's changesAt that throws is said, and its value reads as ending now, so no store keeps it", async () => {
		const { owner, app } = header_owner();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		let ends = Infinity;
		await serve(
			{
				vary: {
					owners: [
						ownerHandle({
							...owner,
							changesAt: () => {
								throw new Error('down');
							}
						})
					]
				}
			},
			() => {
				ends = app().changesAt('t:x', 'a');
			}
		);
		const said = warn.mock.calls.map((c) => String(c[0]));
		warn.mockRestore();
		expect(ends).toBe(0);
		expect(said.some((s) => s.includes('plugin_hook_failed') && s.includes('t: changesAt'))).toBe(
			true
		);
	});

	it("an owner's inputs that throws is said, and the value gets no inputs", async () => {
		const { owner, app } = header_owner();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		let inputs: unknown = 'not asked';
		await serve(
			{
				vary: {
					owners: [
						ownerHandle({
							...owner,
							inputs: () => {
								throw new Error('down');
							}
						})
					]
				}
			},
			() => {
				inputs = app().inputs('t:x', 'a');
			}
		);
		const said = warn.mock.calls.map((c) => String(c[0]));
		warn.mockRestore();
		expect(inputs).toBeUndefined();
		expect(said.some((s) => s.includes('plugin_hook_failed') && s.includes('t: inputs'))).toBe(
			true
		);
	});

	it('a keyed vary read after public headers left is said, naming the vary and the cache-control', async () => {
		const { owner, app } = header_owner();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const event = event_for('/after-public');
		const response = await handle({ vary: { owners: [ownerHandle(owner)] } })({
			event: event as never,
			resolve: async () => {
				// (a page store granted the page to shared caches)
				facts_of(event.request).grant = { sMaxage: 600, headers: {}, tags: [] };
				return new Response('{}', { headers: { 'content-type': 'application/json' } });
			}
		});
		app().vary(event.request, 't:x', 'a');
		await response.text();
		const said = warn.mock.calls.map((c) => String(c[0]));
		warn.mockRestore();
		expect(response.headers.get('cache-control')).toMatch(/^public, .*s-maxage=600/);
		const line = said.find((s) => s.includes('keyed_after_public_headers'));
		expect(line).toMatch(/t:x/);
		expect(line).toMatch(/s-maxage=600/);
	});

	it("a remote call's Kit no-store stamp does not refuse a page store's grant", async () => {
		const event = { ...event_for('/_app/remote/h1/price'), isRemoteRequest: true };
		const response = await handle({ vary: { owners: [ownerHandle(header_owner().owner)] } })({
			event: event as never,
			resolve: async () => {
				// (a page store granted the answer to shared caches)
				facts_of(event.request).grant = { sMaxage: 300, headers: {}, tags: [] };
				return new Response('{}', {
					headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' }
				});
			}
		});
		await response.text();
		expect(response.headers.get('cache-control')).toMatch(/s-maxage=300/);
		expect(response.headers.get('cache-control')).not.toMatch(/no-store/);
	});

	it('two owners that claim one vary are refused when the handle is made', () => {
		const a = ownerHandle({ prefix: 'x:' });
		const b = ownerHandle({ prefix: 'x:y' });
		expect(() => handle({ vary: { owners: [a, b] } })).toThrow(/vary_owner_twice/);
	});

	it('an owner not made with ownerHandle is refused when the handle is made, naming its prefix', () => {
		const copied = { ...ownerHandle({ prefix: 'x:' }) };
		expect(() => handle({ vary: { owners: [copied] } })).toThrow(
			/vary_owner_unknown.*x:|x:.*vary_owner_unknown/s
		);
	});
});
