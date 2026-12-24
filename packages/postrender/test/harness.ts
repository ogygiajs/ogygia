/**
 * One app through core's real handle (`ogygia.handle({ postrender })`), inside Kit's request store
 * as Kit runs it: `serve` is one request, `render` is the page Kit would render.
 */
import { with_request_store } from '@sveltejs/kit/internal/server';
import { handle } from '../../core/src/hooks.ts';
import { facts_of } from '../../core/src/plugin/facts.ts';
import type { RequestFacts } from '../../core/src/plugin/facts.ts';

export type Render = (event: FakeEvent) => Response | Promise<Response>;

export interface FakeEvent {
	url: URL;
	request: Request;
	route: { id: string };
	params: Record<string, string>;
	isDataRequest: boolean;
	isRemoteRequest: boolean;
	cookies: {
		get(name: string): string | undefined;
		getAll(): { name: string; value: string }[];
		set(): void;
		delete(): void;
	};
	getClientAddress(): string;
	setHeaders(h: Record<string, string>): void;
	platform: unknown;
	locals: Record<string, unknown>;
	fetch: typeof fetch;
}

export const html_page = (body: string, headers: Record<string, string> = {}): Response =>
	new Response(`<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`, {
		headers: { 'content-type': 'text/html; charset=utf-8', ...headers }
	});

export interface App {
	serve(
		path: string,
		o?: {
			headers?: Record<string, string>;
			method?: string;
			render?: Render;
			signal?: AbortSignal;
			/** Leave the body unread (the caller reads or cancels it). */
			unread?: boolean;
			/** A Kit data request (`<path>/__data.json`, its `event.url` without either part) or a
			 *  remote call (`<app_dir>/remote/<hash>/<name>?payload=`), as Kit marks them. */
			kind?: 'data' | 'remote';
			/** What Kit hands the app as `event.platform` (adapter-node's `{ req }`). */
			platform?: unknown;
			/** The Kit route id the request matched; default its path. */
			route?: string;
		}
	): Promise<{ response: Response; body: string; facts: RequestFacts }>;
	renders: number;
}

/** An app whose pages `render` makes (a counter page by default). */
export function app(options: Parameters<typeof handle>[0], render?: Render): App {
	const h = handle(options);
	const out: App = {
		renders: 0,
		async serve(path, o = {}) {
			const url = new URL(path, 'https://app.test');
			const request = new Request(url, {
				method: o.method ?? 'GET',
				headers: o.headers ?? {},
				...(o.signal ? { signal: o.signal } : {})
			});
			const cookie = request.headers.get('cookie') ?? '';
			const jar = Object.fromEntries(
				cookie
					.split(';')
					.map((p) => p.trim().split('='))
					.filter((p) => p[0])
					.map(([k, ...v]) => [k, v.join('=')])
			);
			const seen = new URL(url);
			if (o.kind === 'data') {
				seen.pathname = seen.pathname.replace(/\/__data\.json$/, '') || '/';
				seen.searchParams.delete('x-sveltekit-invalidated');
			}
			const event: FakeEvent = {
				url: seen,
				request,
				route: { id: o.route ?? seen.pathname },
				params: {},
				isDataRequest: o.kind === 'data',
				isRemoteRequest: o.kind === 'remote',
				cookies: {
					get: (n) => jar[n],
					getAll: () =>
						Object.entries(jar).map(([name, value]) => ({ name, value: String(value) })),
					set() {},
					delete() {}
				},
				getClientAddress: () => '203.0.113.7',
				setHeaders() {},
				platform: o.platform,
				locals: {},
				fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
					out
						.serve(new URL(String(input)).pathname, {
							headers: Object.fromEntries(new Headers(init?.headers)),
							render: o.render ?? render
						})
						.then((r) => new Response(r.body, r.response))) as typeof fetch
			};
			const response = await with_request_store({ event, state: {} } as never, () =>
				h({
					event: event as never,
					resolve: async () => {
						out.renders++;
						return (o.render ?? render ?? (() => html_page(`render ${out.renders}`)))(event);
					}
				})
			);
			const body = o.unread ? '' : await response.text();
			return { response, body, facts: facts_of(request) };
		}
	};
	return out;
}
