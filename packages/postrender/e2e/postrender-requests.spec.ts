// POSTRENDER, which requests may read, store or clear a stored page, and under which key: over a
// REAL build of the fixture (e2e/app). Each leg boots its own server.
// Usage: pnpm --filter @ogygia/postrender e2e postrender-requests
import { request as http_request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { test, check } from '@ogygia/tooling/e2e';
import { spawn_server, type SpawnedServer } from '@ogygia/tooling/e2e/servers.ts';

const dir = fileURLToPath(new URL('./app', import.meta.url));
const via = (res: { headers: Headers }) => res.headers.get('x-ogygia-postrender') ?? '';

/** Boot the BUILT fixture on `port`; with `origin`, Kit's URL is pinned to it (no Host header). */
function serve_build(port: number, origin: boolean): Promise<SpawnedServer> {
	const base = `http://127.0.0.1:${port}`;
	return spawn_server({
		cmd: 'node',
		args: ['build/index.js'],
		cwd: dir,
		app: null,
		env: { PORT: String(port), ...(origin ? { ORIGIN: base } : {}) },
		url: `${base}/api/state`,
		ready: (res) => res.ok
	});
}

/** A GET with its own Host header (fetch always sends the URL's host). */
function get_as(
	port: number,
	host: string,
	path: string
): Promise<{ body: string; headers: Headers }> {
	return new Promise((resolve, reject) => {
		const req = http_request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
			let body = '';
			res.setEncoding('utf8');
			res.on('data', (c: string) => (body += c));
			res.on('end', () => {
				const headers = new Headers();
				for (const [k, v] of Object.entries(res.headers))
					if (typeof v === 'string') headers.set(k, v);
				resolve({ body, headers });
			});
		});
		req.on('error', reject);
		req.end();
	});
}

test.describe('POSTRENDER requests: what may read, store or clear a stored page, and its key', () => {
	test('a page stored on one host is never served to another', async () => {
		const port = 3079;
		const srv = await serve_build(port, false);
		try {
			const a1 = await get_as(port, 'a.example.com', '/host');
			const a2 = await get_as(port, 'a.example.com', '/host');
			const b1 = await get_as(port, 'b.example.com', '/host');
			check('host a: stored, then a hit', via(a1) === 'stored' && via(a2) === 'hit');
			check(
				'host b: gets its own page, never host a’s',
				b1.body.includes('b.example.com') && !b1.body.includes('a.example.com'),
				`${via(b1)} ${b1.body.slice(0, 200)}`
			);
		} finally {
			await srv.kill();
		}
	});

	test('reads that are not page GETs neither clear nor get the stored page', async () => {
		const port = 3081;
		const base = `http://127.0.0.1:${port}`;
		const srv = await serve_build(port, true);
		try {
			const first = await fetch(`${base}/fr/fr/c/probe`);
			check('stored', via(first) === 'stored', via(first));
			const head = await fetch(`${base}/fr/fr/c/probe`, { method: 'HEAD' });
			const options = await fetch(`${base}/fr/fr/c/probe`, { method: 'OPTIONS' });
			check('HEAD answers', head.status < 500, String(head.status));
			check('HEAD is answered from the stored page', via(head) === 'hit', via(head));
			check('HEAD has no body', (await head.text()) === '', 'a body');
			check('OPTIONS answers', options.status < 500, String(options.status));
			const after = await fetch(`${base}/fr/fr/c/probe`);
			check('HEAD and OPTIONS never cleared the stored page', via(after) === 'hit', via(after));

			const spa = await fetch(`${base}/spa`);
			check('the csr=true page stored', via(spa) === 'stored', via(spa));
			const data = await fetch(`${base}/spa/__data.json?x-sveltekit-invalidated=01`);
			const type = data.headers.get('content-type') ?? '';
			check(
				'its __data.json is Kit’s JSON, never the stored HTML',
				type.includes('application/json') && via(data) === '',
				`${type} ${via(data)}`
			);
		} finally {
			await srv.kill();
		}
	});

	test('an encoded slash keeps its own key: /x/a%2Fb never answers /x/a/b', async () => {
		const port = 3082;
		const base = `http://127.0.0.1:${port}`;
		const srv = await serve_build(port, true);
		try {
			const encoded = await fetch(`${base}/x/a%2Fb`);
			const encoded_html = await encoded.text();
			check('the encoded path renders the slug route', encoded_html.includes('slug a/b'));
			const real = await fetch(`${base}/x/a/b`);
			const real_html = await real.text();
			check(
				'/x/a/b renders its own route, not the stored slug page',
				real_html.includes('the page at a/b') && via(real) !== 'hit',
				`${via(real)} ${real_html.slice(0, 200)}`
			);
		} finally {
			await srv.kill();
		}
	});

	test('the headers a page sets are kept on its stored copy', async () => {
		const port = 3083;
		const base = `http://127.0.0.1:${port}`;
		const srv = await serve_build(port, true);
		try {
			for (const leg of ['stored', 'hit']) {
				const res = await fetch(`${base}/headers`);
				check(`${leg}: answered ${leg}`, via(res) === leg, via(res));
				check(`${leg}: x-probe kept`, res.headers.get('x-probe') === 'kept');
				check(`${leg}: content-language kept`, res.headers.get('content-language') === 'fr');
				check(
					`${leg}: the page's own cache-control wins`,
					res.headers.get('cache-control') === 'public, max-age=60',
					res.headers.get('cache-control') ?? '(none)'
				);
			}
		} finally {
			await srv.kill();
		}
	});
});
