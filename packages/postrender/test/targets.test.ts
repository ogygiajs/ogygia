import { createPublicKey, verify } from 'node:crypto';
import { dedent } from '@ogygia/compiler';
import { afterEach, expect, it, vi } from 'vitest';
import { sigv4a, sigv4a_key } from '../src/targets/aws.ts';
import { evict_then_purge, purger } from '../src/purge.ts';
import type { BackendCaps, EdgeTarget } from '../src/types.ts';

// aws-c-auth's v4a get-vanilla vector (AWS's published signing test suite)
const CREDS = {
	accessKeyId: 'AKIDEXAMPLE',
	secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY'
};

it("SigV4A derives AWS's published key and signs its canonical request and string to sign", () => {
	const k = sigv4a_key(CREDS);
	expect(k.x).toBe('b6618f6a65740a99e650b33b6b4b5bd0d43b176d721a3edfea7e7d2d56d936b1');
	expect(k.y).toBe('865ed22a7eadc9c5cb9d2cbaca1b3699139fedc5043dc6661864218330c8e518');
	const s = sigv4a(
		CREDS,
		'us-east-1',
		{
			method: 'GET',
			url: new URL('https://example.amazonaws.com/'),
			headers: {},
			body: '',
			service: 'service',
			now: Date.UTC(2015, 7, 30, 12, 36)
		},
		{ sign_body: false }
	);
	expect(s.canonical).toBe(dedent`
		GET
		/

		host:example.amazonaws.com
		x-amz-date:20150830T123600Z
		x-amz-region-set:us-east-1

		host;x-amz-date;x-amz-region-set
		e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
	`);
	expect(s.to_sign).toBe(dedent`
		AWS4-ECDSA-P256-SHA256
		20150830T123600Z
		20150830/service/aws4_request
		cf59db423e841c8b7e3444158185aa261b724a5c27cbe762676f3eed19f4dc02
	`);
	const sig = /Signature=([0-9a-f]+)/.exec(s.headers.authorization!)![1]!;
	const pub = createPublicKey({
		key: {
			kty: 'EC',
			crv: 'P-256',
			x: Buffer.from(k.x, 'hex').toString('base64url'),
			y: Buffer.from(k.y, 'hex').toString('base64url')
		},
		format: 'jwk'
	});
	expect(
		verify(
			'sha256',
			Buffer.from(s.to_sign),
			{ key: pub, dsaEncoding: 'der' },
			Buffer.from(sig, 'hex')
		)
	).toBe(true);
});

afterEach(() => {
	vi.useRealTimers();
});

const target = (calls: string[][]): EdgeTarget =>
	({
		name: 'cdn',
		caps: {
			maxFillMs: 1_000,
			prefixPurge: false,
			purge: { perCall: 2, perSecond: 1e9, latencyMs: 1 }
		},
		grant: () => ({}),
		purge: async (sel: { tags: string[] }) => {
			calls.push([...sel.tags]);
		}
	}) as unknown as EdgeTarget;

it('every purge is sent after the evict, and again settledMs (maxFillMs + lagMs) later', async () => {
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date']
	});
	const calls: string[][] = [];
	const p = purger({ edges: [target(calls)], backend: { caps: { lagMs: 500 } as BackendCaps } });
	const evicted = Promise.withResolvers<void>();
	void evict_then_purge(() => evicted.promise, p, { path: '/p', hosts: ['a.com'] });
	await vi.advanceTimersByTimeAsync(0);
	expect(calls).toEqual([]);
	evicted.resolve();
	await vi.advanceTimersByTimeAsync(0);
	expect(calls.length).toBe(1);
	await vi.advanceTimersByTimeAsync(1_499);
	expect(calls.length).toBe(1);
	await vi.advanceTimersByTimeAsync(1);
	expect(calls.length).toBe(2);
});

it('a prefix deeper than the prefix tags reaches only the resources it names, and says so once', async () => {
	const calls: string[][] = [];
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const p = purger({ edges: [target(calls)], backend: { caps: { lagMs: 0 } as BackendCaps } });
	const sel = {
		prefix: '/a/b/c/d',
		host: 'a.com',
		resources: [{ host: 'a.com', path: '/a/b/c/d/e' }]
	};
	expect((await p.purge(sel)).partial).toEqual(['cdn']);
	await p.purge(sel);
	expect(warn.mock.calls.filter((c) => String(c[0]).includes('prefix_purge_partial')).length).toBe(
		1
	);
	warn.mockRestore();
});
