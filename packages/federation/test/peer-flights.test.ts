// A peer's document reads are one flight per key (#294): a caller whose fetch a thaw or a mutation
// let go fetches again, so it never gets the old page, and a thaw evicts only the kept documents it
// names. (An evict by tag fences the whole store while it runs: a fetch out for another page is let
// go too, and read again.)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isHttpError } from '@ogygia/router';
import { startPlugin } from '@ogygia/core/plugin/testing';
import fed_server from '../src/server.ts';
import { PeerHandle } from '../src/peer.ts';

// (the document cache is the app's vary store: a started app opens it)
startPlugin(fed_server, { name: '@ogygia/federation' });

const tick = () => new Promise((r) => setTimeout(r, 0));

type Out = {
	path: string;
	method: string;
	answer: (body: string, sources: string[]) => void;
};

/** A fetch that answers when the test says, with the fragment's path and the sources it read. */
function upstream() {
	const out: Out[] = [];
	vi.stubGlobal('fetch', (url: URL, init?: RequestInit) => {
		const path = new URL(String(url)).searchParams.get('path') ?? '';
		return new Promise<Response>((resolve) => {
			out.push({
				path,
				method: init?.method ?? 'GET',
				answer: (body, sources) =>
					resolve(
						new Response(JSON.stringify({ status: 200, title: 't', css: [], body, path, sources }))
					)
			});
		});
	});
	return out;
}

const gets = (out: Out[]) => out.filter((o) => o.method === 'GET');
const post_of = (out: Out[]) => out.find((o) => o.method === 'POST')!;

const peer = () =>
	new PeerHandle('cms', { origin: 'http://mfe.test', cache: { ttl: 60_000 } }, 'shell');

afterEach(async () => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	await peer().drop('all'); // (the store is the app's: one test's kept pages are not the next's)
});

describe('a peer read is one flight per key (#294)', () => {
	it('a thaw evicts the kept documents whose sources it names, and keeps the others', async () => {
		const out = upstream();
		const cms = peer();
		const x = cms.doc(undefined, '/x', '');
		const y = cms.doc(undefined, '/y', '');
		await tick();
		out[0].answer('x1', ['x']);
		out[1].answer('y1', ['y']);
		await Promise.all([x, y]);
		await cms.drop(new Set(['r:cms:x'])); // a publish thaws x
		expect((await cms.doc(undefined, '/y', '')).body).toBe('y1'); // kept
		const x2 = cms.doc(undefined, '/x', '');
		await tick();
		expect(out).toHaveLength(3); // asked again
		out[2].answer('x2', ['x']);
		expect((await x2).body).toBe('x2');
	});

	it('a thaw of other tags while a fetch is out: the fetch is asked again, and its answer kept', async () => {
		const out = upstream();
		const cms = peer();
		const y = cms.doc(undefined, '/y', '');
		await tick();
		await cms.drop(new Set(['r:cms:x'])); // a publish thaws x while y's fetch is out
		await tick();
		expect(out).toHaveLength(2);
		out[0].answer('y-before', ['y']);
		out[1].answer('y', ['y']);
		expect((await y).body).toBe('y');
		// kept: the next read is the kept copy, with no third fetch
		const again = cms.doc(undefined, '/y', '');
		await tick();
		expect(out).toHaveLength(2);
		expect((await again).body).toBe('y');
	});

	it('a thaw of the tags its answer carries: the waiting caller gets the page fetched again', async () => {
		const out = upstream();
		const cms = peer();
		const x = cms.doc(undefined, '/x', '');
		await tick();
		await cms.drop(new Set(['r:cms:x'])); // the source x changed while the fetch was out
		await tick();
		expect(out).toHaveLength(2);
		out[0].answer('before', ['x']);
		out[1].answer('after', ['x']);
		expect((await x).body).toBe('after');
		expect((await cms.doc(undefined, '/x', '')).body).toBe('after');
		expect(out).toHaveLength(2);
	});

	it('a mutation while a read is out: the reader gets the page as it is after it', async () => {
		const out = upstream();
		const cms = peer();
		const read = cms.doc(undefined, '/p', '');
		await tick();
		const post = cms.postDoc(
			undefined,
			'/p',
			'',
			new ArrayBuffer(0),
			'application/x-www-form-urlencoded'
		);
		await tick();
		await tick();
		expect(gets(out)).toHaveLength(2); // the read, and the read again
		post_of(out).answer('posted', []);
		await post;
		await tick();
		// the read again went out while the POST was: it may be answered from before it, so once the
		// POST ends it is read once more (#331)
		expect(gets(out)).toHaveLength(3);
		gets(out)[0].answer('before', []);
		gets(out)[1].answer('during', []);
		gets(out)[2].answer('after', []);
		expect((await read).body).toBe('after');
	});

	it('a read that starts while a mutation is out: once the mutation ends, no read gets the page from before it', async () => {
		const out = upstream();
		const cms = peer();
		const post = cms.postDoc(
			undefined,
			'/p',
			'',
			new ArrayBuffer(0),
			'application/x-www-form-urlencoded'
		);
		await tick();
		const read = cms.doc(undefined, '/p', ''); // another visitor reads the page while the POST is out
		await tick();
		expect(out).toHaveLength(2);
		out[1].answer('before', []); // the upstream answers that read before it applied the POST
		expect((await read).body).toBe('before'); // (the page as it was when it asked)
		out[0].answer('posted', []); // the POST is applied, and answered
		await post;
		const after = cms.doc(undefined, '/p', ''); // the poster's redirect GET
		await tick();
		expect(out).toHaveLength(3); // the copy from before the POST is not served
		out[2].answer('after', []);
		expect((await after).body).toBe('after');
	});

	it('a page whose sources move during every fetch of it: the read gives up with a 504 and the code said, and does not fetch it forever (#1792)', async () => {
		const out = upstream();
		const warned: string[] = [];
		vi.spyOn(console, 'warn').mockImplementation(
			(...a: unknown[]) => void warned.push(a.join(' '))
		);
		const cms = peer();
		let ended: unknown = null;
		cms.doc(undefined, '/p', '').then(
			() => (ended = 'a page'),
			(e: unknown) => (ended = e)
		);
		for (let n = 0; n < 100; n++) {
			await tick();
			if (ended !== null) break;
			expect(out).toHaveLength(n + 1);
			await cms.drop(new Set(['r:cms:x']));
			out[n].answer(`p@${n}`, ['x']);
		}
		await tick();
		expect(isHttpError(ended) && ended.status).toBe(504);
		expect(out.length).toBeLessThan(100);
		expect(warned.some((w) => w.includes('federation_peer_read_dropped'))).toBe(true);
	});
});
