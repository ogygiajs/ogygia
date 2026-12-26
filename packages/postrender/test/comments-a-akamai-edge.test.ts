import { afterEach, expect, it, vi } from 'vitest';
import { akamai, type AkamaiRequest, type AkamaiResponse } from '../src/edge/akamai.ts';
import { boundKey, edgeKey } from '../src/edge/key.ts';
import { parseLogRecord } from '../src/edge/record.ts';
import type { EdgeNodeSource } from '../src/edge/walk.ts';
import { node_answer } from '../src/origin-edge.ts';

const PLATFORM = Symbol.for('ogygia.edge.akamai');
const BUCKET: readonly EdgeNodeSource[] = [
	{ pure: { kind: 'parity' }, key: { cookie: 'og-vid', mint: { days: 400 } } }
];
const CONSENTED: readonly EdgeNodeSource[] = [
	{
		pure: { kind: 'parity' },
		key: {
			cookie: 'og-vid',
			mint: { days: 400, consent: { cookie: 'consent-cookie', value: 'yes' } }
		}
	}
];

afterEach(() => {
	delete (globalThis as Record<symbol, unknown>)[PLATFORM];
});

/** A platform whose node reads answer the bucket node, then the leaf. */
function install_platform(sources = BUCKET): { logged: string[] } {
	const answers = [node_answer({ name: 'bucket', sources }), node_answer('leaf')];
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
		programs: {
			parity: (_p: unknown, id: string) => (id === '' ? 'none' : String(id.charCodeAt(0) % 2))
		}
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

it('an EdgeWorker ignores an og-vid whose consent was withdrawn: it keys and logs the request as one with none', async () => {
	const seen: { key?: string; vid: string | null; set?: string }[] = [];
	for (const cookie of ['consent-cookie=no', 'og-vid=aaaaaaaaaaaa; consent-cookie=no']) {
		install_platform(CONSENTED);
		const req = fake_request(cookie);
		await half().onClientRequest(req);
		seen.push({
			key: req.vars.get('PMUSER_OG_KEY'),
			vid: parseLogRecord(req.vars.get('PMUSER_OG_VIEW')!)?.vid ?? null,
			set: req.vars.get('PMUSER_OG_SET')
		});
	}
	expect(seen[1]).toEqual(seen[0]);
	expect(seen[1]).toMatchObject({ vid: null, set: undefined });
});

it('an EdgeWorker whose node read fails takes it as a cold node: the request goes on keyed by the walk so far', async () => {
	(globalThis as Record<symbol, unknown>)[PLATFORM] = {
		httpRequest: async () => {
			throw new Error('subrequest failed');
		},
		logger: { log: () => undefined }
	};
	const request = fake_request();
	await half().onClientRequest(request);
	expect(request.headers.get('og-key')).toBe(await boundKey(edgeKey('l', '/b', [], [])));
	expect(request.vars.get('PMUSER_OG_DEPTH')).toBe('0');
});

it('an EdgeWorker with no platform modules to load fails its request, never answers it unkeyed', async () => {
	const request = fake_request();
	// the mocked call goes first: after an unmocked one, its 'http-request' load can still be in
	// flight, and the next import of the same id joins that load and never sees the mock
	vi.doMock('http-request', () => ({ httpRequest: async () => null }));
	try {
		await expect(half().onClientRequest(request)).rejects.toThrow(/'log'/);
	} finally {
		vi.doUnmock('http-request');
	}
	expect(request.headers.has('og-key')).toBe(false);
	// both modules load side by side, so either one's error may come first
	await expect(half().onClientRequest(request)).rejects.toThrow(/'(http-request|log)'/);
	expect(request.headers.has('og-key')).toBe(false);
});
