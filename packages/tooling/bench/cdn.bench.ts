// The fake CDN every simulated and emulated request goes through: pages asked for twice (stored,
// varied, tagged, evicted, answered 304), copies gone stale (revalidated behind the answer, renewed,
// kept through an origin failure, dropped), and an ESI edge that collapses misses, then is purged.
// The clock is the bench's own.
import { bench } from '@bench/heisenbench/bench';
import { chain, FakeCdn, type Origin } from '../src/cdn/index.ts';

const page = (headers: Record<string, string>, body = '<p>page</p>', status = 200): Response =>
	new Response(status === 304 ? null : body, { status, headers });

const get = (path: string, headers: Record<string, string> = {}): Request =>
	new Request(`http://example.test${path}`, { headers });

const paths = (n: number): string[] => Array.from({ length: n }, (_, i) => `/docs/page-${i}?v=1`);

async function twice(all: string[]): Promise<number> {
	let now = 0;
	const edge = new FakeCdn('cloudflare', { now: () => now });
	const shield = new FakeCdn('rfc', {
		now: () => now,
		capacity: all.length,
		drop_stored: ['x-trace']
	});
	const ask = chain([shield, edge], async (request) =>
		page({
			'cache-control': 'public, s-maxage=60',
			'cache-tag': 'docs, page',
			vary: 'Accept-Language',
			etag: '"v1"',
			'x-trace': request.url
		})
	);
	let bytes = 0;
	for (const language of ['en', 'fr', 'en'])
		for (const path of all)
			bytes += (await (await ask(get(path, { 'accept-language': language }))).text()).length;
	for (const path of all)
		bytes += (await ask(get(path, { 'accept-language': 'en', 'if-none-match': 'W/"v1"' }))).status;
	now += 1000;
	return bytes + edge.hits + shield.misses;
}

async function stale(all: string[]): Promise<number> {
	let now = 0;
	let mode: 'first' | 'same' | 'down' | 'private' | 'forbid' | 'brief' = 'first';
	const cdn = new FakeCdn('rfc', { now: () => now });
	const origin: Origin = async () => {
		if (mode === 'down') throw new Error('origin down');
		if (mode === 'same')
			return page({ 'cache-control': 's-maxage=10, stale-while-revalidate=30' }, '', 304);
		if (mode === 'forbid') return page({ 'cache-control': 'no-store' }, '', 304);
		if (mode === 'private') return page({ 'cache-control': 'private' });
		if (mode === 'brief')
			return page({ 'cache-control': 's-maxage=10, stale-while-revalidate=30' });
		return page({
			'cache-control': 's-maxage=10, stale-while-revalidate=30, stale-if-error=300',
			etag: '"v1"'
		});
	};
	let served = 0;
	const round = async (next: typeof mode, at: number): Promise<void> => {
		mode = next;
		now = at;
		for (const path of all) served += (await cdn.serve(get(path), origin)).response.status;
		await cdn.settled();
	};
	await round('first', 0);
	await round('down', 20_000);
	await round('down', 100_000);
	await round('same', 120_000);
	await round('same', 135_000);
	await round('forbid', 200_000);
	await round('first', 300_000);
	await round('private', 400_000);
	await round('brief', 500_000);
	await round('down', 520_000);
	return served + cdn.paths().length;
}

async function edge_includes(all: string[]): Promise<number> {
	let now = 0;
	const cdn = new FakeCdn('akamai', { now: () => now, purge_delay: 5 });
	const origin: Origin = async (request) => {
		const { pathname } = new URL(request.url);
		return pathname.startsWith('/part')
			? page({ 'surrogate-control': 'max-age=60' }, '<b>part</b>')
			: page(
					{
						'surrogate-control': 'max-age=60, content="ESI/1.0"',
						'edge-cache-tag': 'shell'
					},
					'<esi:remove>no edge</esi:remove><esi:include src="/part?a=1&amp;b=2" />'
				);
	};
	let bytes = 0;
	for (const path of all) {
		const both = await Promise.all([cdn.fetch(get(path), origin), cdn.fetch(get(path), origin)]);
		for (const response of both) bytes += (await response.text()).length;
	}
	const stored = cdn.paths().length;
	cdn.fail_purges(true);
	if (cdn.purge()) bytes++;
	cdn.fail_purges(false);
	cdn.purge({ path: all[0]! });
	cdn.purge({ path: '/docs/*' });
	cdn.purge({ tag: 'shell' });
	cdn.purge();
	now += 10;
	return bytes + stored + cdn.paths().length + cdn.includes;
}

bench('fake cdn: twenty pages asked for through two caches', ({ all }) => twice(all), {
	setup: () => ({ all: paths(20) })
});

bench('fake cdn: ten copies gone stale', ({ all }) => stale(all), {
	setup: () => ({ all: paths(10) })
});

bench(
	'fake cdn: ten ESI pages, each missed twice at once, then purged',
	({ all }) => edge_includes(all),
	{
		setup: () => ({ all: paths(10) })
	}
);

// (a cache keyed on a header the edge function sets, and one that refuses to store a varied answer)
async function keyed(all: string[]): Promise<number> {
	const keyed_cdn = new FakeCdn('cloudfront', { now: () => 0 });
	const refusing = new FakeCdn('akamai', { now: () => 0 });
	const origin: Origin = async () =>
		page({
			'cache-control': 'public, s-maxage=60',
			'edge-control': 'max-age=60',
			vary: 'Accept-Language, Accept-Encoding'
		});
	let served = 0;
	for (const key of ['n.%2F&exp%3Ahero;x1=wide', 'n.%2F&exp%3Ahero;x1=tall'])
		for (const path of all) {
			served += (await keyed_cdn.fetch(get(path, { 'og-key': key }), origin)).status;
			served += (await refusing.fetch(get(path), origin)).status;
		}
	return served + keyed_cdn.hits + refusing.misses;
}

bench(
	'fake cdn: twenty pages through a cache keyed on og-key and one that refuses a varied answer',
	({ all }) => keyed(all),
	{ setup: () => ({ all: paths(20) }) }
);
