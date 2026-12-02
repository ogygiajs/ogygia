// Every MCP tool's text, on fixed inputs, as files beside this test (__twin__/). The tools' logic is
// moving into the packages that own it (ogygia/inspect, @ogygia/testing, @ogygia/devtools/report,
// @ogygia/flags/inventory, @ogygia/federation/tools); the files were written by the tools before the
// move, so the tools calling the new functions must answer byte for byte the same.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DevtoolsEvent } from '@ogygia/core/contract';
import { dedent } from '@ogygia/core/plugin/utils';
import { ogp_encode } from '../../devtools/src/profiler/crypto.ts';
import { render_story } from '../../testing/src/story.ts';
import { dispatch_tool } from '../src/mcp.ts';

const said = (out: { content: { text: string }[]; isError?: boolean }) =>
	`${out.isError ? 'isError\n' : ''}${out.content.map((c) => c.text).join('\n')}\n`;
const twin = (name: string) => `./__twin__/${name}.txt`;

type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => void;
async function serve(handler: Handler): Promise<{ origin: string; server: Server }> {
	const server = createServer((req, res) =>
		handler(req, res, new URL(req.url ?? '/', 'http://localhost'))
	);
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}
const close = (server: Server) => new Promise((r) => server.close(r));

const SOURCES: Record<string, string> = {
	plain: '<h1>hi</h1>',
	islands:
		"<script>import Counter from './Counter.svelte' with { wake: 'visible' }; import Box from './Box.svelte' with { wake: 'none' };</script><Counter /><Box />",
	load: "<script>import Cart from './Cart.svelte' with { wake: 'load', keep: 'cart' };</script><Cart />",
	hole: "<script>import Feed from './Feed.svelte' with { render: 'deferred', fetch: 'idle' };</script><Feed />",
	hole_interaction:
		"<script>import Menu from './Menu.svelte' with { render: 'deferred', fetch: 'interaction' };</script><Menu />",
	hole_load: "<script>import Ad from './Ad.svelte' with { render: 'deferred' };</script><Ad />",
	live: "<script>import Price from './Price.svelte' with { render: 'live' };</script><Price />",
	raw: "<script>import Raw from './Raw.svelte' with { region: 'raw' };</script><Raw />",
	hole_wake:
		"<script>import Bad from './Bad.svelte' with { render: 'deferred', wake: 'load' };</script><Bad />",
	preset: "<script>import P from './P.svelte' with { preset: 'nope' };</script><P />",
	captured:
		"<script>import C from './C.svelte' with { wake: 'load' }; let n = $state(0);</script><C onclick={() => n++} />",
	unparsable: '{#if}'
};

describe('the source tools', () => {
	for (const [name, source] of Object.entries(SOURCES))
		for (const tool of ['ogygia_compile', 'ogygia_islands', 'ogygia_check', 'ogygia_explain'])
			it(`${tool} on the ${name} component`, async () => {
				await expect(said(await dispatch_tool(tool, { source }))).toMatchFileSnapshot(
					twin(`${tool}.${name}`)
				);
			});

	it('ogygia_compile with a file name, on the csr=true leg', async () => {
		await expect(
			said(
				await dispatch_tool('ogygia_compile', {
					source: SOURCES.islands,
					filename: 'Page.svelte',
					csr: true
				})
			)
		).toMatchFileSnapshot(twin('ogygia_compile.csr'));
	});

	it('each source tool without a source', async () => {
		const out = await Promise.all(
			['ogygia_compile', 'ogygia_islands', 'ogygia_check', 'ogygia_explain'].map(async (t) =>
				said(await dispatch_tool(t, { source: '  ' }))
			)
		);
		await expect(out.join('---\n')).toMatchFileSnapshot(twin('source.empty'));
	});
});

describe('ogygia_scan and ogygia_flags', () => {
	let root = '';
	beforeAll(() => {
		root = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-twin-')));
		const file = (rel: string, text: string) => {
			mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
			writeFileSync(path.join(root, rel), text);
		};
		file(
			'app/src/routes/+page.svelte',
			"<script>import Counter from '../lib/Counter.svelte' with { wake: 'load' }; import Box from '../lib/Box.svelte' with { wake: 'none' }; import Feed from '../lib/Feed.svelte' with { render: 'deferred', fetch: 'visible' }; import { flag } from '@ogygia/flags'; const beta = flag('beta', { options: [false, true] });</script><Counter /><Box /><Feed />"
		);
		file(
			'app/src/lib/Counter.svelte',
			"<script>import Inner from './Inner.svelte' with { wake: 'visible' }; import Still from './Still.svelte' with { wake: 'none' };</script><Inner /><Still />"
		);
		file(
			'app/src/lib/Bad.svelte',
			"<script>import X from './X.svelte' with { render: 'deferred', wake: 'load' };</script><X />"
		);
		file(
			'app/src/lib/Preset.svelte',
			"<script>import P from './P.svelte' with { preset: 'hero' };</script><P />"
		);
		file('app/src/lib/Broken.svelte', '{#if}');
		file('app/src/lib/Plain.svelte', '<p>plain</p>');
		file(
			'app/src/lib/.hidden/Skip.svelte',
			"<script>import S from './S.svelte' with { wake: 'load' };</script>"
		);
		file(
			'app/src/node_modules/Skip.svelte',
			"<script>import S from './S.svelte' with { wake: 'load' };</script>"
		);
		file(
			'app/src/lib/flags.ts',
			`${dedent`
				import { flag as f } from '@ogygia/flags';
				export const a = f('checkout-v2', { options: ['a', 'b'] });
				export const b = f('beta', { options: [false, true] });
			`}\n`
		);
		file('app/src/lib/types.d.ts', "import { flag } from '@ogygia/flags'; flag('typed-only');");
		file(
			'app/node_modules/.ogygia/flags-manifest.json',
			JSON.stringify({ flags: [], names: ['beta', 'checkout-v2', 'gone'] })
		);
		file('plain/src/lib/Plain.svelte', '<p>plain</p>');
		file('plain/src/lib/x.ts', 'export const x = 1;');
		file(
			'fresh/src/lib/flags.ts',
			`${dedent`
				import { flag } from '@ogygia/flags';
				export const a = flag('fresh', { options: [false, true] });
			`}\n`
		);
		file(
			'matched/src/lib/flags.ts',
			`${dedent`
				import { flag } from '@ogygia/flags';
				export const a = flag('kept', { options: [false, true] });
			`}\n`
		);
		file(
			'matched/node_modules/.ogygia/flags-manifest.json',
			JSON.stringify({ flags: [], names: ['kept'] })
		);
		mkdirSync(path.join(root, 'empty'));
	});
	afterAll(() => rmSync(root, { recursive: true, force: true }));
	const run = async (tool: string, args: Record<string, unknown>) =>
		said(await dispatch_tool(tool, args))
			.replaceAll(root, '<root>')
			.replaceAll(process.cwd(), '<cwd>');

	for (const dir of ['app/src', 'app/src/lib', 'plain/src', 'empty'])
		it(`ogygia_scan over ${dir}`, async () => {
			await expect(await run('ogygia_scan', { dir: path.join(root, dir) })).toMatchFileSnapshot(
				twin(`ogygia_scan.${dir.replaceAll('/', '_')}`)
			);
		});

	for (const dir of ['app', 'plain', 'fresh', 'matched', 'empty'])
		it(`ogygia_flags over ${dir}`, async () => {
			await expect(await run('ogygia_flags', { dir: path.join(root, dir) })).toMatchFileSnapshot(
				twin(`ogygia_flags.${dir}`)
			);
		});

	it('ogygia_profile_open on files that do not open', async () => {
		const not_ogp = path.join(root, 'not.ogp');
		writeFileSync(not_ogp, 'plain text');
		const locked = path.join(root, 'locked.ogp');
		writeFileSync(locked, await ogp_encode({ analysis: {}, meta: {} }, 'right'));
		const not_dump = path.join(root, 'not-dump.ogp');
		writeFileSync(not_dump, await ogp_encode({ hello: 1 }, 'k'));
		const out = [
			await run('ogygia_profile_open', {}),
			await run('ogygia_profile_open', { file: path.join(root, 'missing.ogp') }),
			await run('ogygia_profile_open', { file: not_ogp }),
			await run('ogygia_profile_open', { file: locked }),
			await run('ogygia_profile_open', { file: locked, key: 'wrong' }),
			await run('ogygia_profile_open', { file: not_dump, key: 'k' })
		];
		await expect(
			out.join('---\n').replace(/\(ENOENT[^)]*\)|ENOENT[^\n]*/g, 'ENOENT')
		).toMatchFileSnapshot(twin('ogygia_profile_open.errors'));
	});
});

describe('ogygia_profile', () => {
	const REPORTS = JSON.parse(
		readFileSync(new URL('./__twin__/reports.json', import.meta.url), 'utf8')
	) as Record<string, unknown>;
	let mode = 'ok';
	let resets = 0;
	let at: { origin: string; server: Server };
	beforeAll(async () => {
		at = await serve((req, res, url) => {
			const base = url.pathname.startsWith('/prof') ? '/prof' : '/__profiler';
			if (url.pathname === base) {
				if (mode === 'absent') res.writeHead(404).end('no');
				else if (mode === 'locked') res.writeHead(303, { location: `${base}/login` }).end();
				else res.writeHead(200, { 'content-type': 'text/html' }).end('profiler');
				return;
			}
			if (url.pathname === `${base}/reset`) {
				resets++;
				res.writeHead(303, { location: base }).end();
				return;
			}
			if (url.pathname !== `${base}/page`) {
				res.writeHead(404).end();
				return;
			}
			if (mode === 'busy')
				return void res
					.writeHead(409, { 'content-type': 'application/json' })
					.end(
						JSON.stringify({ busy: true, holder: { kind: 'window', age_ms: 12_400, stale: false } })
					);
			if (mode === 'busy-unknown')
				return void res.writeHead(409, { 'content-type': 'text/plain' }).end('busy');
			if (mode === 'stale' && resets === 0)
				return void res
					.writeHead(409, { 'content-type': 'application/json' })
					.end(
						JSON.stringify({ busy: true, holder: { kind: 'cut', age_ms: 40_000, stale: true } })
					);
			if (mode === 'stale-stuck')
				return void res.writeHead(409, { 'content-type': 'application/json' }).end(
					JSON.stringify({
						busy: true,
						holder: { kind: 'background', age_ms: 40_000, stale: true }
					})
				);
			if (mode === 'html')
				return void res
					.writeHead(500, { 'content-type': 'text/html' })
					.end(
						'<html><head><style>b{}</style></head><body><h1>Boom</h1><p>it   broke</p></body></html>'
					);
			if (mode === 'unauthorized') return void res.writeHead(401).end('no');
			const name = (url.searchParams.get('p') ?? '/').slice(1);
			const report = REPORTS[name];
			if (!report) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('');
			res
				.writeHead(200, { 'content-type': 'application/json' })
				.end(JSON.stringify({ ...(report as object), runs_asked: url.searchParams.get('runs') }));
		});
	});
	afterAll(() => close(at.server));
	const run = async (args: Record<string, unknown>) =>
		said(await dispatch_tool('ogygia_profile', args))
			.replaceAll(at.origin, '<origin>')
			.replaceAll(encodeURIComponent(at.origin), '<origin>');

	for (const name of [
		'full',
		'parent_chain',
		'forecast_order',
		'since_same',
		'since_order',
		'older'
	])
		it(`digests the ${name} report`, async () => {
			mode = 'ok';
			await expect(await run({ url: `${at.origin}/${name}`, runs: 2 })).toMatchFileSnapshot(
				twin(`ogygia_profile.${name}`)
			);
		});

	it('answers each way a profiler can refuse', async () => {
		const out: string[] = [];
		for (const [m, args] of [
			['ok', {}],
			['ok', { url: '/full', origin: `${at.origin}/`, runs: 99 }],
			['ok', { url: `${at.origin}/full?x=1`, base: '/prof/', key: 'k', runs: 0.4 }],
			['absent', { url: `${at.origin}/full` }],
			['locked', { url: `${at.origin}/full` }],
			['locked', { url: `${at.origin}/full`, key: 'wrong' }],
			['busy', { url: `${at.origin}/full` }],
			['busy-unknown', { url: `${at.origin}/full` }],
			['stale', { url: `${at.origin}/older` }],
			['stale-stuck', { url: `${at.origin}/older` }],
			['html', { url: `${at.origin}/full` }],
			['unauthorized', { url: `${at.origin}/full` }],
			['ok', { url: `${at.origin}/missing` }]
		] as const) {
			mode = m;
			resets = 0;
			out.push(`# ${m}\n${await run(args)}`);
		}
		await expect(out.join('---\n')).toMatchFileSnapshot(twin('ogygia_profile.refusals'));
	});

	it('says a profiler it cannot reach is unreachable', async () => {
		const gone = await serve(() => {});
		await close(gone.server);
		const out = said(await dispatch_tool('ogygia_profile', { url: `${gone.origin}/x` }))
			.replaceAll(gone.origin, '<origin>')
			.replace(/\(.*\)\n$/, '(<reason>)\n');
		await expect(out).toMatchFileSnapshot(twin('ogygia_profile.unreachable'));
	});
});

describe('ogygia_fragment', () => {
	let mode = 'signed';
	let at: { origin: string; server: Server };
	beforeAll(async () => {
		at = await serve((_req, res, url) => {
			if (url.pathname === '/og/fragment/page') {
				const status = (
					{ signed: 401, open: 200, absent: 404, odd: 418, zero: 401 } as Record<string, number>
				)[mode];
				return void res.writeHead(status).end('');
			}
			if (url.pathname === '/og/fragment/__catalog') {
				if (mode === 'signed')
					return void res.writeHead(200, { 'content-type': 'application/json' }).end(
						JSON.stringify({
							names: ['kpis', 'chart'],
							widgets: { kpis: { props: ['org', 'range'] }, chart: {} }
						})
					);
				if (mode === 'zero')
					return void res
						.writeHead(200, { 'content-type': 'application/json' })
						.end(JSON.stringify({ names: [] }));
				if (mode === 'absent') return void res.writeHead(200).end('<html>not json</html>');
				return void res.writeHead(404).end('');
			}
			res.writeHead(404).end('');
		});
	});
	afterAll(() => close(at.server));

	for (const m of ['signed', 'open', 'absent', 'odd', 'zero'])
		it(`probes a ${m} origin`, async () => {
			mode = m;
			const out = said(
				await dispatch_tool('ogygia_fragment', { origin: `${at.origin}/some/path` })
			);
			await expect(out.replaceAll(at.origin, '<origin>')).toMatchFileSnapshot(
				twin(`ogygia_fragment.${m}`)
			);
		});

	it('answers a missing, a bad and an unreachable origin', async () => {
		const gone = await serve(() => {});
		await close(gone.server);
		const out = [
			said(await dispatch_tool('ogygia_fragment', {})),
			said(await dispatch_tool('ogygia_fragment', { origin: 'not a url' })),
			said(await dispatch_tool('ogygia_fragment', { origin: gone.origin })).replaceAll(
				gone.origin,
				'<origin>'
			)
		];
		await expect(out.join('---\n')).toMatchFileSnapshot(twin('ogygia_fragment.errors'));
	});
});

describe('the runtime story', () => {
	const FP = 'abcdef0123456789';
	const FP2 = '0011223344556677';
	const ev = (e: Record<string, unknown>) => ({ domain: 'runtime', v: 1, ...e }) as DevtoolsEvent;
	const EVENTS: DevtoolsEvent[] = [
		ev({ name: 'runtime.boot', features: ['router', 'context'], seq: 0, t: 5, realm: 'client' }),
		ev({
			name: 'server.region.rendered',
			fp: FP,
			entry: 'src/lib/Counter.svelte',
			seq: 1,
			t: 99_000,
			realm: 'server'
		}),
		ev({
			name: 'region.connected',
			fp: FP,
			entry: 'src/lib/Counter.svelte',
			wake: 'load',
			deferred: false,
			nested: true,
			seq: 2,
			t: 10,
			realm: 'client'
		}),
		ev({ name: 'wake.fired', fp: FP, seq: 3, t: 12, realm: 'client' }),
		ev({ name: 'region.hydrate.done', fp: FP, ms: 3.14159, seq: 4, t: 15, realm: 'client' }),
		ev({ name: 'interaction.replay', fp: FP, clicks: 2, seq: 5, t: 16, realm: 'client' }),
		ev({
			name: 'server.region.rendered',
			fp: FP2,
			entry: 'src/lib/Ghost.svelte',
			seq: 6,
			t: 99_001,
			realm: 'server'
		}),
		ev({
			name: 'wake.scheduled',
			fp: 'ffeeddccbbaa0099',
			when: 'visible',
			seq: 7,
			t: 20,
			realm: 'client'
		}),
		ev({
			name: 'region.connected',
			fp: 'ffeeddccbbaa0099',
			wake: 'load',
			deferred: true,
			nested: false,
			seq: 8,
			t: 21,
			realm: 'client'
		}),
		ev({
			name: 'region.hydrate.failed',
			fp: '9999888877776666',
			entry: 'src/lib/Boom.svelte',
			message: 'x is not defined',
			seq: 9,
			t: 30,
			realm: 'client'
		}),
		ev({
			name: 'region.server.applied',
			entry: 'src/lib/Greeting.svelte',
			endpoint: '/__ogygia__/r?id=a',
			bytes: 120,
			revalidate: false,
			wait_ms: 40,
			seq: 10,
			t: 40,
			realm: 'client'
		}),
		ev({
			name: 'region.server.applied',
			entry: 'src/lib/Greeting.svelte',
			endpoint: '/__ogygia__/r?id=a',
			bytes: 120,
			revalidate: true,
			seq: 11,
			t: 50,
			realm: 'client'
		}),
		ev({
			name: 'region.server.applied',
			endpoint: '/__ogygia__/r?id=b',
			bytes: 80,
			revalidate: false,
			seq: 12,
			t: 41,
			realm: 'client'
		}),
		ev({ name: 'nav.start', seq: 13, t: 60, realm: 'client' }),
		ev({ name: 'nav.finish', seq: 14, t: 70, realm: 'client' })
	];

	it('tells each region, each hole and the anomalies', async () => {
		const out = [
			render_story('http://localhost/blog', EVENTS),
			render_story('http://localhost/', []),
			render_story('http://localhost/', [EVENTS[1], EVENTS[6]])
		];
		await expect(`${out.join('\n---\n')}\n`).toMatchFileSnapshot(twin('story'));
	});
});
