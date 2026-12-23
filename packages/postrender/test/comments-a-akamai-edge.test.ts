import { afterEach, expect, it } from 'vitest';
import { akamai, type AkamaiRequest, type AkamaiResponse } from '../src/edge/akamai.ts';
import { parseLogRecord } from '../src/edge/record.ts';
import type { EdgeNodeSource } from '../src/edge/walk.ts';
import { node_answer } from '../src/origin-edge.ts';

const PLATFORM = Symbol.for('ogygia.edge.akamai');
const BUCKET: readonly EdgeNodeSource[] = [
	{ pure: { kind: 'parity' }, key: { cookie: 'og-vid', mint: { days: 400 } } }
];

afterEach(() => {
	delete (globalThis as Record<symbol, unknown>)[PLATFORM];
});

/** A platform whose node reads answer the bucket node, then the leaf. */
function install_platform(): { logged: string[] } {
	const answers = [node_answer({ name: 'bucket', sources: BUCKET }), node_answer('leaf')];
	const logged: string[] = [];
	(globalThis as Record<symbol, unknown>)[PLATFORM] = {
		httpRequest: async () => {
			const a = answers.shift() ?? node_answer(null);
			return {
				status: a.status,
				getHeader: (n: string) => (n in a.headers ? [a.headers[n]!] : null)
			};
		},
		logger: { log: (f: string, ...args: unknown[]) => void logged.push([f, ...args].join(' ')) }
	};
	return { logged };
}

function fake_request(cookie?: string): AkamaiRequest & {
	headers: Map<string, string>;
	vars: Map<string, string>;
} {
	const headers = new Map<string, string>(cookie === undefined ? [] : [['cookie', cookie]]);
	const vars = new Map<string, string>();
	return {
		headers,
		vars,
		host: 'www.example.com',
		path: '/b',
		query: '',
		getHeaders: () => Object.fromEntries([...headers].map(([k, v]) => [k, [v]])),
		getHeader: (n) => (headers.has(n) ? [headers.get(n)!] : null),
		setHeader: (n, v) => void headers.set(n, v),
		removeHeader: (n) => void headers.delete(n),
		setVariable: (n, v) => void vars.set(n, v),
		getVariable: (n) => vars.get(n),
		cacheKey: { includeVariable: () => undefined }
	};
}

const half = () =>
	akamai({
		tier: 'dynamic',
		endpoint: '/__ogygia__',
		programs: { parity: (_p: unknown, id: string) => String(id.charCodeAt(0) % 2) }
	});

it("an EdgeWorker that mints an og-vid sends it to origin in the request's cookie header", async () => {
	install_platform();
	const req = fake_request('theme=dark');
	await half().onClientRequest(req);
	const set = req.vars.get('PMUSER_OG_SET');
	expect(set).toMatch(/^og-vid=/);
	const id = /^og-vid=([^;]+)/.exec(set!)![1]!;
	expect(req.headers.get('cookie')).toContain(`og-vid=${id}`);
	expect(req.headers.get('cookie')).toContain('theme=dark');
});

it("an EdgeWorker sets its log record while it handles the request, from the request's fields alone", async () => {
	install_platform();
	const req = fake_request('og-vid=aaaaaaaaaaaa');
	await half().onClientRequest(req);
	const record = req.vars.get('PMUSER_OG_VIEW');
	expect(record).toBeDefined();
	expect(parseLogRecord(record!)).toMatchObject({ kind: 'page', depth: 1, rid: null });
});

it('an EdgeWorker that minted an og-vid adds its Set-Cookie to the response the browser gets', async () => {
	install_platform();
	const req = fake_request();
	const h = half();
	await h.onClientRequest(req);
	const out = new Map<string, string[]>([['content-type', ['text/html']]]);
	const res: AkamaiResponse = {
		getHeaders: () => Object.fromEntries(out),
		getHeader: (n) => out.get(n) ?? null,
		setHeader: (n, v) => void out.set(n, [v]),
		addHeader: (n, v) => void out.set(n, [...(out.get(n) ?? []), v]),
		removeHeader: (n) => void out.delete(n)
	};
	await h.onClientResponse(req, res);
	expect(out.get('set-cookie')).toEqual([req.vars.get('PMUSER_OG_SET')]);
});
