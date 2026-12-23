/**
 * `@ogygia/postrender/edge/akamai` (§8.2): the EdgeWorker's half. The key is a variable
 * (`PMUSER_OG_KEY`, in the cache ID through `cacheKey.includeVariable`), forwarded as `og-key`
 * for origin's proof; nodes are cached sub-requests to the node URL under the app's endpoint;
 * `maxWalk` is the tier's sub-request count. No secret: edge to origin is mTLS Edge Server to
 * Origin, which the EdgeWorker never touches.
 *
 * Not done here: the tracking parameters are left out of the key but still forwarded (the
 * EdgeWorker's query rewrite is unverified), so origin sees `query: other` and keeps nothing for
 * such a request. That fails closed.
 *
 * @packageDocumentation
 */
import { vidLine } from '@ogygia/core/edge-cookie';
import { clock, random } from '@ogygia/machine';
import { AKAMAI_SUBREQUESTS, LOG_RECORD_BYTES } from '../defaults.ts';
import { base64url } from '../hash.ts';
import { EGRESS, TARGETED_HEADERS, vary_without_key } from './egress.ts';
import { NO_CACHE, boundKey, edgeKey } from './key.ts';
import { logRecord } from './record.ts';
import { cookie_with, edge_request } from './request.ts';
import { strip_query } from './strip.ts';
import { walk, type EdgeOptions, type NodeRead } from './walk.ts';
import { node_url, readNodeAnswer } from './wire.ts';

export interface AkamaiEdgeOptions extends Omit<EdgeOptions, 'maxWalk'> {
	tier: 'basic' | 'dynamic' | 'enterprise';
	/** `<base><islands_endpoint()>` of the app, e.g. '/__ogygia__'. Origin answers node reads only
	 *  under it. */
	endpoint: string;
}

/** The EdgeWorkers request surface the half uses (`EW.IngressClientRequest`). */
export interface AkamaiRequest {
	readonly host: string;
	readonly path: string;
	readonly query: string;
	getHeaders(): Record<string, string[]>;
	getHeader(name: string): string[] | null;
	setHeader(name: string, value: string): void;
	removeHeader(name: string): void;
	setVariable(name: string, value: string): void;
	getVariable(name: string): string | undefined;
	readonly cacheKey: { includeVariable(name: string): void };
}

/** The EdgeWorkers response surface (`EW.EgressClientResponse`). */
export interface AkamaiResponse {
	getHeaders(): Record<string, string[]>;
	getHeader(name: string): string[] | null;
	setHeader(name: string, value: string): void;
	addHeader(name: string, value: string): void;
	removeHeader(name: string): void;
}

type HttpRequest = (
	url: string,
	o?: { method?: string; headers?: Record<string, string> }
) => Promise<{
	readonly status: number;
	getHeader(name: string): string[] | null;
}>;
type Logger = { log(format: string, ...args: unknown[]): void };

const EMULATED_PLATFORM_MODULES = Symbol.for('ogygia.edge.akamai');

async function platform(): Promise<{ httpRequest: HttpRequest; logger: Logger }> {
	const given = (globalThis as Record<symbol, unknown>)[EMULATED_PLATFORM_MODULES] as
		| { httpRequest: HttpRequest; logger: Logger }
		| undefined;
	if (given) return given;
	const [http, log] = await Promise.all([
		import(/* @vite-ignore */ 'http-request' as string) as Promise<{ httpRequest: HttpRequest }>,
		import(/* @vite-ignore */ 'log' as string) as Promise<{ logger: Logger }>
	]);
	return { httpRequest: http.httpRequest, logger: log.logger };
}

/** The EdgeWorker's two event handlers: the bundle's main.js exports them as they are, so neither
 *  reads `this`. */
export function akamai(o: AkamaiEdgeOptions): {
	onClientRequest: (request: AkamaiRequest) => Promise<void>;
	onClientResponse: (request: AkamaiRequest, response: AkamaiResponse) => Promise<void>;
} {
	const opts: EdgeOptions = { ...o, maxWalk: AKAMAI_SUBREQUESTS[o.tier] };
	return {
		async onClientRequest(request) {
			const { httpRequest } = await platform();
			for (const h of Object.keys(request.getHeaders()))
				if (h.toLowerCase().startsWith('og-')) request.removeHeader(h);
			const query = strip_query(new URLSearchParams(request.query), o.strip ?? []);
			const header = (n: string) => request.getHeader(n)?.[0];
			const req = edge_request(request.host, request.path, query, header);
			const w = await walk(
				req,
				{
					now: clock.wall(),
					random: (n) => base64url(random.bytes(n)),
					nodes: {
						async get(key): Promise<NodeRead> {
							// oxlint-disable-next-line ogygia/no-silent-failures -- a failed node read is a cold node: the walk stops and the request is forwarded, private
							const res = await httpRequest(node_url(o.endpoint, key, req.path)).catch(() => null);
							return res === null ? null : readNodeAnswer(res.status, (h) => res.getHeader(h)?.[0]);
						}
					}
				},
				opts
			);
			const key = w.bypass
				? NO_CACHE
				: await boundKey(edgeKey('l', req.resource, w.walk, w.hashes));
			request.setVariable('PMUSER_OG_KEY', key);
			request.cacheKey.includeVariable('PMUSER_OG_KEY');
			request.setHeader('og-key', key);
			if (w.bypass) request.setVariable('PMUSER_OG_BYPASS', '1');
			if (w.vid?.minted) {
				// @why an EdgeWorker may rewrite the cookie header in onClientRequest, unverified (§24.5) (test: test/comments-a-akamai-edge.test.ts › an EdgeWorker that mints an og-vid sends it to origin in the request's cookie header)
				request.setHeader('cookie', cookie_with(header('cookie'), 'og-vid', w.vid.value));
				request.setVariable('PMUSER_OG_SET', vidLine(w.vid.value, w.vid.days));
			}
			request.setVariable('PMUSER_OG_DEPTH', String(w.walk.length));
			// @why Akamai's custom log field holds request information only (test: test/comments-a-akamai-edge.test.ts › an EdgeWorker sets its log record while it handles the request, from the request's fields alone)
			request.setVariable(
				'PMUSER_OG_VIEW',
				logRecord(
					{
						rid: null,
						kind: 'page',
						depth: w.walk.length,
						vid: w.vid?.consented ? w.vid.value : null,
						purpose: header('sec-purpose') ?? null,
						a: w.usedEntry ? (req.cookie('og-a') ?? null) : null,
						key,
						error: null
					},
					LOG_RECORD_BYTES.akamai - 'PMUSER_OG_VIEW'.length
				)
			);
		},
		async onClientResponse(request, response) {
			const { logger } = await platform();
			const key = request.getVariable('PMUSER_OG_KEY');
			const granted = response.getHeader('og-key-granted')?.[0];
			const set = request.getVariable('PMUSER_OG_SET');
			const plan = EGRESS.decide({
				keyed: request.getVariable('PMUSER_OG_DEPTH') !== '0' || key === NO_CACHE,
				granted: granted !== undefined,
				keyMatches: granted === undefined || granted === key,
				minted: set !== undefined
			});
			for (const h of Object.keys(response.getHeaders())) {
				const name = h.toLowerCase();
				if (name.startsWith('og-') || TARGETED_HEADERS.includes(name)) response.removeHeader(h);
			}
			const vary = vary_without_key(response.getHeader('vary')?.join(', ') ?? null);
			if (vary === null) response.removeHeader('vary');
			else response.setHeader('vary', vary);
			if (plan.browser !== 'as-is') response.setHeader('cache-control', plan.browser);
			// @why an EdgeWorker's Set-Cookie reaches the browser only with the pass-set-cookie-policy metadata tag (§22) (test: test/comments-a-akamai-edge.test.ts › an EdgeWorker that minted an og-vid adds its Set-Cookie to the response the browser gets)
			if (plan.setVid && set !== undefined) response.addHeader('set-cookie', set);
			if (plan.error) logger.log('og1e&e=%s', plan.error);
		}
	};
}
