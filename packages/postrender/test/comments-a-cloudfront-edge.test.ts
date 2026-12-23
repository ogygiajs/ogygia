import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { og_viewer_response } from '../src/edge/cloudfront-runtime.ts';
import { cloudfrontFunction } from '../src/edge/cloudfront.ts';
import { boundKey, edgeKey } from '../src/edge/key.ts';
import { parseLogRecord } from '../src/edge/record.ts';
import { member_hash, serializeMember } from '../src/edge/wire.ts';
import type { EdgeNodeSource } from '../src/edge/walk.ts';
import { kvs_keys } from '../src/kvs.ts';
import { build8 } from '../src/tags.ts';

type CfRequest = { headers: Record<string, { value: string } | undefined> };

/** Runs the generated viewer-request function with the runtime's modules stubbed. */
async function run(
	source: string,
	kv: Map<string, string>,
	cookie: string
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
	const req = await handler({
		request: {
			uri: '/p',
			headers: { host: { value: 'example.com' }, cookie: { value: cookie } },
			querystring: {}
		},
		context: { requestId: 'RID' }
	});
	return { req, logs };
}

const APP = 'shop';
const B = build8('v1');

it('a CloudFront KeyValueStore value no ogygia build wrote stops the walk, and the request goes on unkeyed', async () => {
	const kv = new Map([[kvs_keys.pointer(APP), B]]);
	kv.set(await kvs_keys.resource(APP, B, 'example.com', '/p', [], []), 'v;p=:bm90IGpzb24=:;x=h');
	const { req, logs } = await run(
		cloudfrontFunction({ event: 'viewer-request', app: APP }),
		kv,
		''
	);
	expect(req.headers['og-key']!.value).toBe(await boundKey(edgeKey('l', '/p', [], [])));
	expect(parseLogRecord(logs[0]!)).toMatchObject({ depth: 0 });
});

it('CloudFront reads a malformed og-vid as none and never mints one', async () => {
	const sources: readonly EdgeNodeSource[] = [
		{ pure: { kind: 'echo' }, key: { cookie: 'og-vid', mint: { days: 400 } } }
	];
	const kv = new Map([[kvs_keys.pointer(APP), B]]);
	kv.set(
		await kvs_keys.resource(APP, B, 'example.com', '/p', [], []),
		serializeMember('who', sources)
	);
	const text = cloudfrontFunction({
		event: 'viewer-request',
		app: APP,
		programs: { echo: `function echo(p, key) { return key === '' ? 'none' : 'id'; }` }
	});
	const hash = member_hash('who', sources);
	for (const [cookie, value] of [
		['og-vid=bad!id', 'none'],
		['', 'none'],
		['og-vid=aaaaaaaaaaaa', 'id']
	] as const) {
		const { req, logs } = await run(text, kv, cookie);
		expect(req.headers['og-key']!.value).toBe(
			await boundKey(edgeKey('l', '/p', [['who', value]], [hash]))
		);
		expect(parseLogRecord(logs[0]!)?.vid ?? null).toBe(value === 'id' ? 'aaaaaaaaaaaa' : null);
		expect(req.headers.cookie?.value ?? '').toBe(cookie);
	}
});

it('CloudFront ignores an og-vid whose consent was withdrawn: its key is empty and its record names none', async () => {
	const sources: readonly EdgeNodeSource[] = [
		{
			pure: { kind: 'echo' },
			key: {
				cookie: 'og-vid',
				mint: { days: 400, consent: { cookie: 'consent-cookie', value: 'yes' } }
			}
		}
	];
	const kv = new Map([[kvs_keys.pointer(APP), B]]);
	kv.set(
		await kvs_keys.resource(APP, B, 'example.com', '/p', [], []),
		serializeMember('who', sources)
	);
	const text = cloudfrontFunction({
		event: 'viewer-request',
		app: APP,
		programs: { echo: `function echo(p, key) { return key === '' ? 'none' : 'id'; }` }
	});
	const hash = member_hash('who', sources);
	for (const [cookie, value] of [
		['og-vid=aaaaaaaaaaaa', 'none'],
		['og-vid=aaaaaaaaaaaa; consent-cookie=no', 'none'],
		['og-vid=aaaaaaaaaaaa; consent-cookie=yes', 'id']
	] as const) {
		const { req, logs } = await run(text, kv, cookie);
		expect(req.headers['og-key']!.value, cookie).toBe(
			await boundKey(edgeKey('l', '/p', [['who', value]], [hash]))
		);
		expect(parseLogRecord(logs[0]!)?.vid ?? null).toBe(value === 'id' ? 'aaaaaaaaaaaa' : null);
	}
});

it("a CloudFront viewer response that sees no og-key on its request leaves a granted answer's cache-control alone", () => {
	const respond = (sent: string | null) => {
		const res = {
			headers: {
				'og-key-granted': { value: 'l.%2Fp' },
				'cache-control': { value: 'public, max-age=60' }
			} as Record<string, { value: string }>
		};
		og_viewer_response({
			request: { headers: sent === null ? {} : { 'og-key': { value: sent } } },
			response: res
		});
		return res.headers['cache-control']?.value;
	};
	expect(respond(null)).toBe('public, max-age=60');
	expect(respond('l.%2Fother')).toBe('no-store');
	expect(respond('l.%2Fp')).toBe('public, max-age=60');
});

it('route groups match one segment, an optional one, or any rest, erase (group) segments, and try static routes first', () => {
	const text = cloudfrontFunction({
		event: 'viewer-request',
		app: APP,
		routes: ['/', '/p/[id]', '/p/new', '/blog/[...rest]', '/(app)/docs/[[lang]]']
	});
	const table = JSON.parse(/const ROUTES = (.*);/.exec(text)![1]!) as [string, string][];
	const group = (path: string) => table.find(([re]) => new RegExp(re).test(path))?.[1] ?? null;
	expect(group('/p/new')).toBe('/p/new');
	expect(group('/p/42')).toBe('/p/[]');
	expect(group('/p/42/x')).toBeNull();
	expect(group('/blog')).toBe('/blog/[...]');
	expect(group('/blog/a/b')).toBe('/blog/[...]');
	expect(group('/docs')).toBe('/(app)/docs/[[]]');
	expect(group('/docs/en')).toBe('/(app)/docs/[[]]');
	expect(group('/')).toBe('/');
});

it('a CloudFront store with no build pointer, or no node for the page or its route, lets the request go on unkeyed', async () => {
	const text = cloudfrontFunction({ event: 'viewer-request', app: APP, routes: ['/[slug]'] });
	const unkeyed = await boundKey(edgeKey('l', '/p', [], []));
	const none = await run(text, new Map(), '');
	expect(none.req.headers['og-key']!.value).toBe(unkeyed);
	const empty = await run(text, new Map([[kvs_keys.pointer(APP), B]]), '');
	expect(empty.req.headers['og-key']!.value).toBe(unkeyed);
	expect(parseLogRecord(empty.logs[0]!)).toMatchObject({ depth: 0 });
});
