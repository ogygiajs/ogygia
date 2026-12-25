// A read whose flight the store let go (an evict, a thaw or a mutation) reads again: what that
// flight fetched may be the page from before.
import { afterEach, expect, it, vi } from 'vitest';
import { STALE } from '@ogygia/machine';
import { startPlugin } from '@ogygia/core/plugin/testing';
import fed_server from '../src/server.ts';
import { PeerHandle } from '../src/peer.ts';

const fed = startPlugin(fed_server, { name: '@ogygia/federation' });

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it('a read whose flight was let go reads again, and never answers with that flight', async () => {
	const stores = fed.app.stores;
	const open = stores.open.bind(stores);
	let let_go = 0;
	vi.spyOn(stores, 'open').mockImplementation(((o: never) => {
		const store = open(o) as unknown as { share: (...a: unknown[]) => Promise<unknown> };
		const share = store.share.bind(store);
		store.share = (...a: unknown[]) => (let_go++ === 0 ? Promise.resolve(STALE) : share(...a));
		return store;
	}) as never);
	let asked = 0;
	vi.stubGlobal('fetch', async () => {
		asked++;
		return new Response(JSON.stringify({ status: 200, title: 't', css: [], body: `B${asked}` }));
	});
	const cms = new PeerHandle('cms', { origin: 'http://mfe.test', cache: { ttl: 60_000 } }, 'shell');
	expect((await cms.doc(undefined, '/p', '')).body).toBe('B1');
	expect(let_go).toBe(2);
});
