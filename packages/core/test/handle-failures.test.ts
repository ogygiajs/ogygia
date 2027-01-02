// THE HANDLE'S OWN FAILURES (hooks.ts). A request the handle cannot read (a path that does not
// decode, a batch body that is not JSON, a client the adapter cannot name) is answered with its
// status, never thrown; a page whose render throws still ends the request's owner; and options
// the handle refuses are refused when it is made.
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { OgygiaHandleOptions } from '../src/hooks.ts';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/rate-limit', () => ({ rate_limit: { max: 0, windowMs: 60_000 } }));
vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions: {} }),
	region_url: {},
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: null,
	route_page_nodes: null
}));

const { handle } = await import('../src/hooks.ts');
const { request_scope } = await import('../src/plugin/request-scope.ts');
const {
	PAGE_FACTS_HEADER,
	PAGE_FACTS_ROUTE_HEADER,
	PAGE_LOOKUP_ID_HEADER,
	lookup_fetched,
	lookup_opened
} = await import('../src/server/page-facts.ts');
const { scope } = await import('@ogygia/machine');

function event(
	path: string,
	o: {
		method?: string;
		body?: string;
		headers?: Record<string, string>;
		ip?: () => string;
		data?: boolean;
		signal?: AbortSignal;
	} = {}
) {
	const u = new URL(path, 'https://app.test');
	return {
		url: u,
		request: new Request(u, {
			method: o.method ?? 'GET',
			headers: o.headers,
			body: o.body,
			signal: o.signal
		}),
		getClientAddress: o.ip ?? (() => '203.0.113.7'),
		cookies: { get: () => undefined, getAll: () => [] },
		route: { id: '/x' },
		params: {},
		isDataRequest: !!o.data,
		setHeaders() {},
		platform: undefined,
		locals: {}
	} as never;
}

const page = async () => new Response('page', { headers: { 'content-type': 'text/html' } });

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe('a request the handle cannot read', () => {
	it('a path whose percent-encoding does not decode is a 400, and the page is never rendered', async () => {
		const resolve = vi.fn(page);
		const res = await handle()({ event: event('/a/%E0%A4%A'), resolve } as never);
		expect(res.status).toBe(400);
		expect(resolve).not.toHaveBeenCalled();
	});

	it('a batch from a client the adapter cannot name is a 429 (fail closed)', async () => {
		const res = await handle()({
			event: event('/__ogygia__', {
				method: 'POST',
				body: '[]',
				headers: { 'content-type': 'application/json' },
				ip: () => {
					throw new Error('no address on this platform');
				}
			}),
			resolve: page
		} as never);
		expect(res.status).toBe(429);
	});

	it('a batch body that is not JSON is a 400', async () => {
		const res = await handle()({
			event: event('/__ogygia__', {
				method: 'POST',
				body: '[not json',
				headers: { 'content-type': 'application/json' }
			}),
			resolve: page
		} as never);
		expect(res.status).toBe(400);
	});
});

describe('a page whose render throws', () => {
	it('the throw goes on to Kit, and the request’s owner ends with it', async () => {
		const e = event('/a');
		const request = (e as { request: Request }).request;
		const owner = request_scope(request);
		await expect(
			handle()({
				event: e,
				resolve: async () => {
					throw new Error('the page threw');
				}
			} as never)
		).rejects.toThrow('the page threw');
		expect(owner.closed).toBe(true);
	});
});

describe('a page-facts data request', () => {
	it('an answer whose headers cannot change goes out as a copy that names its route (a lookup that ran only some loads can trust it)', async () => {
		const answer = Response.redirect('https://app.test/elsewhere', 302);
		const res = await handle()({
			event: event('/a/__data.json', { data: true, headers: { [PAGE_FACTS_HEADER]: '1' } }),
			resolve: async () => answer
		} as never);
		expect(res.status).toBe(302);
		expect(res.headers.get('location')).toBe('https://app.test/elsewhere');
		expect(JSON.parse(decodeURIComponent(res.headers.get(PAGE_FACTS_ROUTE_HEADER)!))).toEqual({
			id: '/x',
			params: {}
		});
	});

	it('an answer no copy can hold (an error response) goes out as it is', async () => {
		const answer = Response.error();
		const res = await handle()({
			event: event('/a/__data.json', { data: true, headers: { [PAGE_FACTS_HEADER]: '1' } }),
			resolve: async () => answer
		} as never);
		expect(res).toBe(answer);
		expect(res.headers.get(PAGE_FACTS_ROUTE_HEADER)).toBeNull();
	});

	it('a Kit data answer whose headers cannot change keeps its body in the copy', async () => {
		const body = '{"type":"data","nodes":[null]}\n';
		const answer = await fetch(`data:application/json,${encodeURIComponent(body)}`);
		expect(() => answer.headers.set('x-probe', '1')).toThrow();
		const res = await handle()({
			event: event('/a/__data.json', { data: true, headers: { [PAGE_FACTS_HEADER]: '1' } }),
			resolve: async () => answer
		} as never);
		expect(await res.text()).toBe(body);
		expect(res.headers.get(PAGE_FACTS_ROUTE_HEADER)).not.toBeNull();
	});

	it('whose lookup already gave up runs no page load', async () => {
		const resolve = vi.fn(page);
		const res = await handle()({
			event: event('/a/__data.json', {
				data: true,
				headers: { [PAGE_FACTS_HEADER]: '1', [PAGE_LOOKUP_ID_HEADER]: lookup_opened(scope()) },
				signal: AbortSignal.abort()
			}),
			resolve
		} as never);
		expect(resolve).not.toHaveBeenCalled();
		expect(res.status).toBe(204);
	});

	it("keeps its lookup's place until the handle has finished answering it, though the lookup's fetch settled first", async () => {
		const hold = scope();
		const id = lookup_opened(hold);
		let end: (() => void) | undefined;
		const answering = handle()({
			event: event('/a/__data.json', {
				data: true,
				headers: { [PAGE_FACTS_HEADER]: '1', [PAGE_LOOKUP_ID_HEADER]: id }
			}),
			resolve: () => new Promise<Response>((r) => (end = () => r(new Response('{}'))))
		} as never);
		await vi.waitFor(() => expect(end).toBeDefined());
		lookup_fetched(id);
		expect(hold.closed).toBe(false);
		end!();
		await answering;
		expect(hold.closed).toBe(true);
	});

	it('with a lookup id ogygia never opened answers as any page-facts request does', async () => {
		const resolve = vi.fn(page);
		const res = await handle()({
			event: event('/a/__data.json', {
				data: true,
				headers: { [PAGE_FACTS_HEADER]: '1', [PAGE_LOOKUP_ID_HEADER]: 'forged' }
			}),
			resolve
		} as never);
		expect(resolve).toHaveBeenCalledTimes(1);
		expect(res.headers.get(PAGE_FACTS_ROUTE_HEADER)).not.toBeNull();
	});

	it("that carries a lookup id but no page-facts header is the app's own data request and holds no place", async () => {
		const hold = scope();
		const id = lookup_opened(hold);
		const res = await handle()({
			event: event('/a/__data.json', { data: true, headers: { [PAGE_LOOKUP_ID_HEADER]: id } }),
			resolve: page
		} as never);
		expect(res.headers.get(PAGE_FACTS_ROUTE_HEADER)).toBeNull();
		lookup_fetched(id);
		expect(hold.closed).toBe(true);
	});

	it("gives its lookup's place back when the page's answer fails", async () => {
		const hold = scope();
		const id = lookup_opened(hold);
		await expect(
			handle()({
				event: event('/a/__data.json', {
					data: true,
					headers: { [PAGE_FACTS_HEADER]: '1', [PAGE_LOOKUP_ID_HEADER]: id }
				}),
				resolve: async () => {
					throw new Error('the page threw');
				}
			} as never)
		).rejects.toThrow('the page threw');
		lookup_fetched(id);
		expect(hold.closed).toBe(true);
	});
});

describe('a page whose headers cannot change', () => {
	it('with server delta on, the page goes out as the platform made it, without the vary', async () => {
		const flag = globalThis as { __OGYGIA_SERVER_DELTA__?: boolean };
		flag.__OGYGIA_SERVER_DELTA__ = true;
		try {
			const answer = new Response('page', { headers: { 'content-type': 'text/html' } });
			Object.defineProperty(answer.headers, 'append', {
				value: () => {
					throw new TypeError('immutable');
				}
			});
			const res = await handle()({ event: event('/a'), resolve: async () => answer } as never);
			expect(res.status).toBe(200);
			expect(res.headers.get('vary')).toBeNull();
		} finally {
			delete flag.__OGYGIA_SERVER_DELTA__;
		}
	});
});

describe('a page with an early hole whose headers cannot change', () => {
	it('goes out under the platform’s own policy: the script’s hash is not added, and nothing throws', async () => {
		const { set_request_event_stub } = await import('./_stubs/server.request-event.ts');
		const { note_early_hole } = await import('../src/early-hole-note.ts');
		const e = event('/a');
		set_request_event_stub(() => e);
		try {
			const csp = "script-src 'self'";
			const answer = new Response('page', {
				headers: { 'content-type': 'text/html', 'content-security-policy': csp }
			});
			Object.defineProperty(answer.headers, 'set', {
				value: () => {
					throw new TypeError('immutable');
				}
			});
			const res = await handle()({
				event: e,
				resolve: async (
					_: unknown,
					o: { transformPageChunk: (c: { html: string; done: boolean }) => unknown }
				) => {
					note_early_hole('/__ogygia__?id=abcdef012345&sig=s');
					await o.transformPageChunk({
						html: '<html><head></head><body></body></html>',
						done: true
					});
					return answer;
				}
			} as never);
			expect(res.status).toBe(200);
			expect(res.headers.get('content-security-policy')).toBe(csp);
		} finally {
			set_request_event_stub(null);
		}
	});
});

describe('options the handle refuses', () => {
	it('`transform` is told where it moved', () => {
		expect(() => handle({ transform: () => '' } as never)).toThrow(
			expect.objectContaining({ code: 'handle_transform_moved' })
		);
	});

	it('in production, a secret too short to sign with is refused', () => {
		vi.stubEnv('DEV', false);
		expect(() => handle({ secret: 'short' })).toThrow(
			expect.objectContaining({ code: 'handle_secret_too_short' })
		);
	});

	it('a build that says DEV (NODE_ENV=development at build time) still refuses a short secret: only the dev server may use one (#2697)', () => {
		vi.stubEnv('DEV', true);
		expect(() => handle({ secret: 'short' })).toThrow(
			expect.objectContaining({ code: 'handle_secret_too_short' })
		);
	});
});

describe('config in a second home is not representable', () => {
	it('handle() is value-free: plugin config is not in its options type', () => {
		expectTypeOf<OgygiaHandleOptions>().not.toHaveProperty('presets');
		expectTypeOf<OgygiaHandleOptions>().not.toHaveProperty('content');
		expectTypeOf<OgygiaHandleOptions>().not.toHaveProperty('markdown');
	});

	it('handle() behaves identically with or without plugin config values', async () => {
		const html = '<!doctype html><html><head><title>t</title></head><body><p>page</p></body></html>';
		const ev = event('/p');
		const through = async (opts: OgygiaHandleOptions = {}): Promise<string> => {
			let out = '';
			await handle(opts)({
				event: ev,
				resolve: async (_e, o) => {
					out = (await o!.transformPageChunk!({ html, done: true })) ?? '';
					return new Response(out, { headers: { 'content-type': 'text/html' } });
				}
			} as never);
			return out;
		};
		const plugin_config = {
			presets: { card: { wake: 'load' } },
			content: { markdown: {}, presets: { pg: { markdown: {} } } },
			markdown: { headingIds: true }
		};
		expect(await through(plugin_config as never)).toBe(await through());
	});
});
