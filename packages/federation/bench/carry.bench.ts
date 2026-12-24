// What a federation hop carries, per request: the claims the shell signs for a peer that reads
// varies (the visitor, the browser id, each carried vary recomputed), the fragment's reads noted
// back into the shell's read set, the read set a forwarded render reports, and a mounted peer
// read for each request (a blue-green switch) and its page answered. Then a peer that cannot be
// reached: the shared render fails and the call rejects. The network is a stand-in fetch.
import { bench } from '@bench/heisenbench/bench';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { READ, readable } from '@ogygia/core/server';
import {
	hop_claims,
	note_reads,
	reads_back,
	reads_of,
	vary_names,
	type VaryRef
} from '../src/carry.ts';
import { mount } from '../src/mount.ts';
import { PeerHandle } from '../src/peer.ts';
import fed_server from '../src/server.ts';
import type { Peer } from '../src/types.ts';
import type { FragmentDocument } from '../src/wire.ts';

const { app } = startPlugin(fed_server, { name: '@ogygia/federation' });

const REFS: readonly VaryRef[] = [
	'cookie:currency',
	{ vary: 'flag@main:hero' },
	'header:accept-language',
	{ vary: 'flag@main:hero' },
	'banner:top'
];

function requests(n: number): Request[] {
	return Array.from(
		{ length: n },
		(_, i) =>
			new Request(`https://shop.example.com/cms/p${i}`, {
				headers: { cookie: `currency=EUR; og-vid=b1c2d3e4f5a6b7c8d9e${i % 10}` }
			})
	);
}

bench(
	'federation carry: 40 hops, each its claims signed and the fragment’s reads noted back',
	async ({ reqs }) => {
		let n = 0;
		const names = vary_names(REFS);
		for (const request of reqs) {
			const claims = await hop_claims(app, request, names);
			n += Object.keys(claims ?? {}).length;
			const carried = { 'flag@main:hero': 'wide' };
			const back = reads_back(
				{ 'flag@main:hero': 'wide', 'cookie:currency': 'EUR', 'cookie:session': null },
				carried
			);
			note_reads(app, request, 'cms', back, carried);
			n += Object.keys(reads_of(app, request)).length;
		}
		return n;
	},
	{ setup: () => ({ reqs: requests(40) }), scale: (_ctx, k) => ({ reqs: requests(40 * k) }) }
);

const DOC: FragmentDocument = {
	status: 200,
	title: 'Catalog',
	css: ['<link rel="stylesheet" href="https://cms.example.test/s.css">'],
	body: '<main>catalog</main>',
	server_ms: 4
} as FragmentDocument;

/** A peer as `mount()` sees it: its document answered at once. */
function stand_in_peer(label: string): Peer {
	return {
		name: label,
		origin: `https://${label}.example.test`,
		label,
		vary: [],
		doc: async () => DOC
	} as unknown as Peer;
}

bench(
	'federation mount: 40 requests to a mounted peer read per request (blue or green), each page loaded and its view read',
	async ({ def, reqs }) => {
		const page = def as unknown as {
			load: { run: (c: unknown) => Promise<unknown> };
			component: { [READ]: (e: { request: Request }) => Promise<{ html: string }> };
		};
		let bytes = 0;
		for (const request of reqs) {
			const url = new URL(request.url);
			await page.load.run({ request, url, params: { rest: url.pathname }, setHeaders() {} });
			bytes += (await page.component[READ]({ request })).html.length;
		}
		return bytes;
	},
	{
		setup: () => {
			const blue = stand_in_peer('blue');
			const green = stand_in_peer('green');
			const def = mount(
				readable((e) => (new URL(e.request.url).pathname.endsWith('1') ? green : blue))
			);
			return { def, reqs: requests(40) };
		}
	}
);

bench(
	'federation peer: a cached peer that cannot be reached, its shared render failing for 10 requests',
	async ({ reqs }) => {
		const g = globalThis as { fetch: typeof fetch };
		const real = g.fetch;
		g.fetch = (async () => {
			throw new TypeError('fetch failed');
		}) as typeof fetch;
		const warn = console.warn;
		console.warn = () => {};
		let failed = 0;
		try {
			const peer = new PeerHandle(
				'cms',
				{ origin: 'http://mfe.test', cache: { ttl: 60_000 } },
				'shell'
			);
			for (const request of reqs)
				await peer.doc(request, '/p', '').then(
					() => {},
					() => failed++
				);
		} finally {
			g.fetch = real;
			console.warn = warn;
		}
		return failed;
	},
	{ setup: () => ({ reqs: requests(10) }) }
);
