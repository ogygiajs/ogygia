// `when()` and `mount()` over `Readable`s: a gated route that is closed does not exist (404 under an
// owned base, fall-through without), any `Readable<boolean>` is a gate (a boolean flag is one), and
// a `Readable` of a peer picks the peer a mount hops to for each request (a canary). The stand-ins
// are core's `readable()`: the router and federation import nothing from flags.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readable } from '@ogygia/core/server';
import { routes, when } from '@ogygia/router';
import { mount } from '../src/mount.ts';
import { PeerHandle } from '../src/peer.ts';
import type { Peer } from '../src/types.ts';

afterEach(() => vi.unstubAllGlobals());

const doc_json = () => JSON.stringify({ status: 200, title: 't', css: [], body: 'B' });

/** A boolean "flag" for the request: on when the query names it. */
const flag_on = (name: string) =>
	readable(async (e) => new URL(e.request.url).searchParams.get('on') === name);

describe('when(): a gated-off route does not exist', () => {
	it('endpoint: off → fall-through (null, no base); on → served', async () => {
		const app = routes({
			'/api/x': when(flag_on('api'), { GET: (c) => c.json({ ok: 1 }) })
		});
		expect(await app.fetch(new Request('http://s/api/x'))).toBeNull();
		const on = await app.fetch(new Request('http://s/api/x?on=api'));
		expect(on!.status).toBe(200);
		expect(await on!.json()).toEqual({ ok: 1 });
	});

	it('page under an owned base: off → 404 without ever touching the page (no network)', async () => {
		vi.stubGlobal('fetch', async () => {
			throw new Error('gated-off mount must never fetch');
		});
		const app = routes(
			{
				'/cms/[...rest]': when(
					flag_on('cms'),
					mount(new PeerHandle('cms', { origin: 'http://never.test' }, 'shell'))
				)
			},
			{ base: '/app' }
		);
		const res = await app.fetch(new Request('http://s/app/cms/hello'));
		expect(res!.status).toBe(404);
	});

	it('the gate may be an async predicate over c', async () => {
		const app = routes({
			'/maybe': when(async (c) => c.url.searchParams.has('yes'), { GET: (c) => c.json({}) })
		});
		expect(await app.fetch(new Request('http://s/maybe'))).toBeNull();
		expect((await app.fetch(new Request('http://s/maybe?yes')))!.status).toBe(200);
	});
});

describe('mount(Readable<Peer>): the per-request peer', () => {
	it('hops to the peer the Readable gives for each request', async () => {
		const seen: string[] = [];
		vi.stubGlobal('fetch', async (u: URL | string) => {
			seen.push(String(u));
			return new Response(doc_json());
		});
		const v1 = new PeerHandle('cms', { origin: 'http://a.test' }, 'shell');
		const v2 = new PeerHandle('cms', { origin: 'http://b.test' }, 'shell');
		const canary = readable(async (e): Promise<Peer> =>
			new URL(e.request.url).searchParams.has('canary') ? v2 : v1
		);
		const app = routes({ '/cms/[...rest]': mount(canary) });
		const on = await app.fetch(new Request('http://shell/cms/x?canary'));
		expect(on!.status).toBe(200);
		expect(seen[0]).toContain('http://b.test');
		const off = await app.fetch(new Request('http://shell/cms/x'));
		expect(off!.status).toBe(200);
		expect(seen[1]).toContain('http://a.test');
	});

	it('a Readable that gives no peer throws, naming the fix', async () => {
		const app = routes({
			'/cms/[...rest]': mount(readable(() => 'not-a-peer' as unknown as Peer))
		});
		// the throw happens inside the page load → the host's 500 pipeline, with the fix in its
		// message
		await expect(app.fetch(new Request('http://shell/cms/x'))).rejects.toThrow(/must yield a peer/);
	});
});
