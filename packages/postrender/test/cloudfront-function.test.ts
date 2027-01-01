import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { boundKey, edgeKey } from '../src/edge/key.ts';
import { cloudfrontFunction } from '../src/edge/cloudfront.ts';
import { logRecord } from '../src/edge/record.ts';
import { walk, type EdgeNode } from '../src/edge/walk.ts';
import { serializeMember } from '../src/edge/wire.ts';
import { kvs_keys } from '../src/kvs.ts';
import { build8 } from '../src/tags.ts';

const PROGRAM = `function split(p, key, now) { return key === 'b' ? 'B' : 'A'; }`;
const split = (_p: unknown, key: string) => (key === 'b' ? 'B' : 'A');

type CfRequest = {
	headers: Record<string, { value: string } | undefined>;
	querystring: Record<string, unknown>;
};

/** Runs the generated viewer-request function with the runtime's modules stubbed. */
async function run(
	source: string,
	kv: Map<string, string>,
	event: unknown
): Promise<{ req: CfRequest; logs: string[] }> {
	const logs: string[] = [];
	const cf = {
		kvs: () => ({
			get: async (k: string) => (kv.has(k) ? kv.get(k)! : Promise.reject(new Error('missing')))
		}),
		logCustomData: (s: string) => void logs.push(s)
	};
	const body = source.replace(/^import .*$/gm, '');
	const handler = runInNewContext(`${body}\nhandler;`, { cf, crypto: { createHash }, Buffer }) as (
		e: unknown
	) => Promise<CfRequest>;
	return { req: await handler(event), logs };
}

it('the generated CloudFront function fits 10 KB with the flags programs', () => {
	const text = cloudfrontFunction({
		event: 'viewer-request',
		app: 'shop',
		programs: { split: PROGRAM },
		routes: ['/', '/p/[id]', '/blog/[...rest]']
	});
	expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(10_240);
});

it('a function over 10 KB is refused, naming its largest parts', () => {
	expect(() =>
		cloudfrontFunction({
			event: 'viewer-request',
			app: 'shop',
			programs: { big: `function big() { return '${'x'.repeat(12_000)}'; }` }
		})
	).toThrow(/programs/);
});

it('the CloudFront function makes the same key as the walk every other edge runs', async () => {
	const app = 'shop';
	const b = build8('v1');
	const node: EdgeNode = { name: 'v', sources: [{ cookie: 'who' }], hash: '', bypass: [] };
	const member = serializeMember('v', node.sources);
	const host = 'example.com';
	const kv = new Map<string, string>([[kvs_keys.pointer(app), b]]);
	kv.set(await kvs_keys.resource(app, b, host, '/p?a=1', [], []), member);
	const hash = /x="([^"]+)"/.exec(member)![1]!;
	kv.set(await kvs_keys.resource(app, b, host, '/p?a=1', [['v', 'b']], [hash]), 'leaf');
	const text = cloudfrontFunction({ event: 'viewer-request', app, strip: ['utm_*'] });
	const { req, logs } = await run(text, kv, {
		request: {
			uri: '/p',
			headers: {
				host: { value: host },
				cookie: { value: 'who=b' },
				'og-key': { value: 'l.forged' }
			},
			querystring: { a: { value: '1' }, utm_source: { value: 'x' } }
		},
		context: { requestId: 'RID1' }
	});
	const w = await walk(
		{
			host,
			path: '/p',
			resource: '/p?a=1',
			cookie: (n) => (n === 'who' ? 'b' : undefined),
			header: () => undefined
		},
		{
			now: 0,
			random: () => '',
			nodes: { get: async (k) => (k.split('&').length === 1 ? { ...node, hash } : 'leaf') }
		},
		{ programs: { split }, maxWalk: 4 }
	);
	const key = await boundKey(edgeKey('l', '/p?a=1', w.walk, w.hashes));
	expect(req.headers['og-key']!.value).toBe(key);
	expect(req.headers['og-rid']!.value).toBe('RID1');
	expect(req.querystring.utm_source).toBeUndefined();
	expect(logs[0]).toBe(
		logRecord(
			{ rid: 'RID1', kind: 'page', depth: 1, vid: null, purpose: null, a: null, key, error: null },
			800
		)
	);
});
