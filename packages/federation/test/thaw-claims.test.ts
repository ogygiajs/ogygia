// PEER-THAW: the receiver names a thaw notice's peer by the key that verified its signature, never
// by a body field, and refuses an unsigned call before doing any work.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { federate } from '../src/federate.ts';
import { sign_headers, THAW_PATH } from '../src/wire.ts';
import { set_federation } from '../src/registry.ts';
import { serve_federation } from '../src/serve.ts';
import fed_server from '../src/server.ts';
import { register_hooks } from '../../core/src/plugin/hooks.ts';

startPlugin(fed_server, { name: '@ogygia/federation' });

function key_pair(): { pub: string; priv: string } {
	const { publicKey, privateKey } = generateKeyPairSync('ed25519');
	return {
		pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
		priv: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
	};
}

const CMS = key_pair();
const SITE = key_pair();

function thaw_event(
	body: { id: string; hop: number; tags: string[] | 'all'; from?: string },
	signer: string
): RequestEvent {
	const url = new URL(THAW_PATH, 'http://shell.test');
	const bytes = new TextEncoder().encode(JSON.stringify(body));
	const payload = bytes.buffer.slice(
		bytes.byteOffset,
		bytes.byteOffset + bytes.byteLength
	) as ArrayBuffer;
	const headers = {
		'content-type': 'application/json',
		...sign_headers(signer, 'POST', url, payload)
	};
	return {
		url,
		request: new Request(url, { method: 'POST', headers, body: payload }),
		cookies: { get: () => undefined },
		locals: {}
	} as unknown as RequestEvent;
}

function unsigned_event(body: {
	id: string;
	hop: number;
	tags: string[];
	from?: string;
}): RequestEvent {
	const url = new URL(THAW_PATH, 'http://shell.test');
	return {
		url,
		request: new Request(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		}),
		cookies: { get: () => undefined },
		locals: {}
	} as unknown as RequestEvent;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	set_federation(null);
});

describe('a signed thaw notice that names another peer in its body', () => {
	it('thaws only tags under the signer name, never the body name', async () => {
		vi.stubGlobal('fetch', async () => new Response('{}'));
		federate({
			name: 'shell',
			audience: 'shell.test',
			peers: {
				cms: { origin: 'http://cms.test', key: CMS.pub },
				site: { origin: 'http://site.test', key: SITE.pub }
			}
		});
		const applied: string[][] = [];
		const leave = register_hooks({
			invalidate(tags: string[]) {
				applied.push(tags);
			}
		});
		try {
			const res = await serve_federation(
				thaw_event(
					{ id: 'n-other', hop: 0, tags: ['p:/secret', 'a:pages', 's:doc:1'], from: 'site' },
					CMS.priv
				)
			);
			expect(res!.status).toBe(200);
			await res!.text();
			expect(applied).toEqual([['p:cms:/secret', 'a:cms', 'r:cms:s:doc:1']]);
		} finally {
			leave();
		}
	});
});

describe('an unsigned thaw call', () => {
	it('is a 401 and does no work: no evict, no purge, no outbox send', async () => {
		const forwarded: string[] = [];
		vi.stubGlobal('fetch', async (u: URL) => {
			forwarded.push(String(u));
			return new Response('{}');
		});
		federate({
			name: 'shell',
			audience: 'shell.test',
			peers: { cms: { origin: 'http://cms.test', key: CMS.pub } }
		});
		const applied: string[][] = [];
		const leave = register_hooks({
			invalidate(tags: string[]) {
				applied.push(tags);
			}
		});
		try {
			const res = await serve_federation(
				unsigned_event({ id: 'n-unsigned', hop: 0, tags: ['s:doc:1'], from: 'cms' })
			);
			expect(res!.status).toBe(401);
			await res!.text();
			await new Promise((r) => setTimeout(r, 0));
			expect(applied).toEqual([]);
			expect(forwarded).toEqual([]);
		} finally {
			leave();
		}
	});
});
