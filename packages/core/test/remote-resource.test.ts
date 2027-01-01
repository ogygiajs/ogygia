// A REMOTE `query` IS A RESOURCE (flags spec §12.11, postrender §17.7): `Resource.kind` 'remote',
// id `${remoteId}?${payload}`; Kit's `private, no-store` stamp is Kit's default, not the app's word.
import { afterEach, describe, expect, it } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { scope, STALE } from '@ogygia/machine';
import { facts_of } from '../src/plugin/facts.ts';
import { OwnerRegistry } from '../src/plugin/owners.ts';
import { set_vary_keyed } from '../src/plugin/reads.ts';
import type { Got, Resource } from '../src/plugin/vary.ts';
import {
	answer,
	browser_owner,
	DEFAULT_VID,
	install_model,
	KIT_DEFAULT
} from '../src/server/request-model.ts';
import { memory_backend } from '../src/server/vary-memory.ts';
import { vary_stores } from '../src/server/vary-store.ts';

afterEach(() => set_vary_keyed(null));

const KIT_STAMP = 'private, no-store';

function remote_answer(grant: boolean): Response {
	install_model({
		registry: new OwnerRegistry({ browser: browser_owner(), opted: true }),
		visitor: undefined,
		vid: DEFAULT_VID,
		secure: true
	});
	const url = new URL('https://app.test/_app/remote/h1/price?payload=WyJhIl0');
	const request = new Request(url);
	const facts = facts_of(request);
	facts.appCacheControl = KIT_DEFAULT;
	facts.grant = grant ? { sMaxage: 300, headers: {}, tags: [] } : null;
	const event = { request, url } as unknown as RequestEvent;
	return answer(event, new Response('{}', { headers: { 'cache-control': KIT_STAMP } }));
}

describe('a remote call', () => {
	it("without a page store's grant, a remote answer keeps Kit's bytes", () => {
		expect(remote_answer(false).headers.get('cache-control')).toBe(KIT_STAMP);
	});

	it("a remote answer that read a keyed vary, with no page store's grant, keeps Kit's no-store", () => {
		install_model({
			registry: new OwnerRegistry({
				owners: [{ prefix: 't:', recompute: () => 'a' }],
				browser: browser_owner(),
				opted: true
			}),
			visitor: undefined,
			vid: DEFAULT_VID,
			secure: true
		});
		set_vary_keyed((name) => name === 't:x');
		const url = new URL('https://app.test/_app/remote/h1/price?payload=WyJhIl0');
		const request = new Request(url);
		const facts = facts_of(request);
		facts.appCacheControl = KIT_DEFAULT;
		facts.reads.vary('t:x', 'a');
		const event = { request, url } as unknown as RequestEvent;
		const res = answer(event, new Response('{}', { headers: { 'cache-control': KIT_STAMP } }));
		expect(res.headers.get('cache-control')).toMatch(/no-store/);
	});

	it("a remote query's Kit no-store stamp does not refuse the page store's grant", () => {
		const cc = remote_answer(true).headers.get('cache-control') ?? '';
		expect(cc).toMatch(/s-maxage=300/);
		expect(cc).not.toMatch(/no-store/);
	});

	it('a remote query that read a flag is stored once per variant and never across them', async () => {
		const stores = vary_stores({
			owner: (name) =>
				name === 'flag:checkout'
					? {
							prefix: 'flag:',
							recompute: (request: Request) => request.headers.get('x-arm') ?? undefined
						}
					: undefined,
			build: () => 'b1',
			wait_until: () => null
		});
		const store = stores.open<string>({
			name: 'postrender',
			backend: memory_backend(),
			ttl: () => 60_000
		});
		const RES: Resource = { kind: 'remote', id: 'h1/price?WyJhIl0', host: 'app.test' };
		const call = (arm: string) =>
			store.get_in(
				RES,
				new Request('https://app.test/_app/remote/h1/price?payload=WyJhIl0', {
					headers: { 'x-arm': arm }
				}),
				new AbortController().signal,
				scope()
			);
		const settle = async (got: Got<string> | typeof STALE, value: string, arm: string) => {
			if (got === STALE || 'hit' in got) throw new Error('no ticket');
			const t = 'open' in got ? got.open : got.alone;
			await t!.settle(value, { perVisitor: null, varies: new Map([['flag:checkout', arm]]) }, []);
		};
		await settle(await call('classic'), 'classic price', 'classic');
		await settle(await call('express'), 'express price', 'express');
		expect(await call('classic')).toMatchObject({ hit: 'classic price' });
		expect(await call('express')).toMatchObject({ hit: 'express price' });
		const other = await store.get_in(
			{ ...RES, id: 'h1/price?WyJiIl0' },
			new Request('https://app.test/x', { headers: { 'x-arm': 'classic' } }),
			new AbortController().signal,
			scope()
		);
		expect(other).not.toHaveProperty('hit');
	});
});
