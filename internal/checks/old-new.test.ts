// The old-against-new check's comparator (old-new-snapshot.ts): what it rewrites, what it must not,
// and that a difference or an unstable route is always reported.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
	Blobs,
	build_key_of,
	compare,
	shared_keys,
	first_difference,
	links_in,
	library_code,
	mask_of,
	masked,
	normalize_headers,
	normalize_text,
	static_routes,
	type AppShot,
	type RouteShot,
	type Shot
} from './old-new-snapshot.ts';

const BASE = { build_key: 'a'.repeat(64) };
const NEXT = { build_key: 'b'.repeat(64) };

test('two builds of the same source read the same once build key and response mark are rewritten', () => {
	const page = (b: typeof BASE, mark: string) =>
		`<script data-og-mark="${mark}" src="/x.js"></script><p data-og-mark="${mark}">${b.build_key}</p>`;
	assert.equal(
		normalize_text(page(BASE, 'ef9642e7ecb49305f7d5a3f4'), BASE),
		normalize_text(page(NEXT, '59c6a538d8ae4aa61eb03e9a'), NEXT)
	);
});

test('a content hash in a file name is never rewritten, so a renamed chunk shows', () => {
	const a = normalize_text('import("./chunks/B7q0PtRE.js")', BASE);
	const b = normalize_text('import("./chunks/Vd9YwY9W.js")', NEXT);
	assert.notEqual(a, b);
});

test("Kit's remote entries compare in any order, and nothing else is reordered", () => {
	const entries = (ids: string[]) =>
		[
			'remotes: {',
			...ids.map((id) => `\t\t\t'${id}': __memo(() => import('./chunks/remote-${id}.js')),`),
			'}'
		].join('\n');
	assert.equal(
		normalize_text(entries(['11t944q', 'sdlfdq', '681ci']), BASE),
		normalize_text(entries(['681ci', '11t944q', 'sdlfdq']), NEXT)
	);
	assert.notEqual(normalize_text('a\nb', BASE), normalize_text('b\na', NEXT));
});

test("a static file's mtime is dropped from its headers, its size and every other header kept", () => {
	const headers = (mtime: number, cache: string): Array<[string, string]> => [
		['Date', new Date(mtime).toUTCString()],
		['Last-Modified', new Date(mtime).toUTCString()],
		['ETag', `W/"1234-${mtime}"`],
		['Cache-Control', cache],
		['Content-Length', '1234'],
		['Set-Cookie', 'a=1'],
		['Set-Cookie', 'b=2']
	];
	const a = normalize_headers(headers(1, 'public, max-age=60'), BASE);
	assert.deepEqual(a, normalize_headers(headers(2, 'public, max-age=60'), NEXT));
	assert.equal(a.etag, 'W/"1234-<file mtime>"');
	assert.equal(a['set-cookie'], 'a=1\nb=2');
	assert.notDeepEqual(a, normalize_headers(headers(1, 'no-store'), NEXT));
});

test('an etag that is the hash of the body as sent is rewritten, any other etag kept', () => {
	const etag = (v: string, body: string) => normalize_headers([['etag', v]], BASE, body).etag;
	assert.equal(etag('"14gjg8x"', '14gjg8x'), '"<hash of the body>"');
	assert.equal(etag('W/"14gjg8x"', '14gjg8x'), 'W/"<hash of the body>"');
	assert.equal(etag('"v2"', '14gjg8x'), '"v2"');
});

test('a page links to its own root paths, without fragments, Kit assets or other origins', () => {
	const html = [
		'<a href="/a#top"></a><form action="/b?x=1&amp;y=2"></form><x-r data-src="/_og/islands?id=1"></x-r>',
		'<script src="/_app/immutable/x.js"></script><a href="//cdn.example.com/x"></a><a href="https://example.com/"></a>'
	].join('');
	assert.deepEqual(links_in(html), ['/a', '/b?x=1&y=2', '/_og/islands?id=1']);
});

test('the parameterless routes come from folder names, groups dropped', () => {
	assert.deepEqual(static_routes(['', 'about', '(marketing)/pricing', 'blog/[slug]', '(app)']), [
		'/',
		'/about',
		'/pricing'
	]);
});

test('first_difference names the line and the column where two texts part', () => {
	assert.equal(first_difference('a\nb', 'a\nb'), 'identical');
	assert.match(
		first_difference('a\nbcd', 'a\nbXd'),
		/^line 2, column 2:\n {2}base: bcd\n {2}new: {2}bXd$/
	);
});

function shot(app: Partial<AppShot>): Shot {
	return {
		tree: { ref: 'x', dirty: false },
		apps: {
			'apps/a': { build_key: 'k', files: {}, modules: {}, routes: {}, capped: false, ...app }
		}
	};
}
const route = (r: Partial<RouteShot>): RouteShot => ({
	status: 200,
	headers: {},
	body: 'b1',
	stable: true,
	...r
});

test('every changed, added or removed file, module and route is a difference', () => {
	const base = shot({
		files: { 'client/a.js': '1', 'client/gone.js': '2' },
		modules: { 'client /work/a.svelte': '1' },
		routes: { '/': route({}), '/h': route({ headers: { 'cache-control': 'no-store' } }) }
	});
	const next = shot({
		files: { 'client/a.js': '9', 'client/new.js': '3' },
		modules: { 'client /work/a.svelte': '1' },
		routes: { '/': route({ status: 404 }), '/h': route({ headers: { 'cache-control': 'public' } }) }
	});
	const { differences } = compare(base, next);
	assert.deepEqual(
		differences.map((d) => `${d.kind} ${d.key}: ${d.detail}`),
		[
			'file client/a.js: content differs',
			'file client/gone.js: only in base',
			'file client/new.js: only in new',
			'route /: status: base 200, new 404',
			'route /h: header cache-control: base "no-store", new "public"'
		]
	);
	assert.equal(compare(base, base).differences.length, 0);
});

test('a route asked twice is compared past only the tokens that changed between the asks', () => {
	const page = (id: string, n: number, extra = '') => `<p data-i="${id}">render #${n}</p>${extra}`;
	const texts: Record<string, string> = {
		b1: page('7dc0c09d-a6e5', 5),
		b2: page('35ef12b1-91cd', 6),
		n1: page('a6a3c9bf-1756', 7),
		n2: page('69d19450-5670', 8),
		n3: page('a6a3c9bf-1756', 7, '<b>new</b>')
	};
	const read = { base: (k: string) => texts[k], next: (k: string) => texts[k] };
	const base = shot({
		routes: { '/r': route({ body: 'b1', stable: false, second: route({ body: 'b2' }) }) }
	});
	const same = shot({
		routes: { '/r': route({ body: 'n1', stable: false, second: route({ body: 'n2' }) }) }
	});
	const changed = shot({
		routes: { '/r': route({ body: 'n3', stable: false, second: route({ body: 'n3' }) }) }
	});
	const ok = compare(base, same, read);
	assert.deepEqual(ok.differences, []);
	assert.deepEqual(ok.varying, [{ app: 'apps/a', url: '/r', tokens: 2 }]);
	assert.deepEqual(
		compare(base, changed, read).differences.map((d) => d.detail),
		['body differs (past the tokens that vary per request)']
	);
});

test('a route whose two answers differ in shape is skipped with its reason, never dropped silently', () => {
	const texts: Record<string, string> = { b1: 'a b', b2: 'a b c', n1: 'x' };
	const read = { base: (k: string) => texts[k], next: (k: string) => texts[k] };
	const base = shot({
		routes: { '/now': route({ body: 'b1', stable: false, second: route({ body: 'b2' }) }) }
	});
	const next = shot({ routes: { '/now': route({ body: 'n1' }) } });
	const { differences, skipped } = compare(base, next, read);
	assert.equal(differences.length, 0);
	assert.deepEqual(skipped, [
		{ app: 'apps/a', url: '/now', why: "body: base's two answers differ in shape" }
	]);
});

test('the tokens that differ between two answers are masked, a changed separator is a new shape', () => {
	assert.deepEqual(mask_of('id="ab-1" n=5', 'id="cd-2" n=5'), new Set([2]));
	assert.equal(masked('id="ab-1" n=5', new Set([2])), 'id="<varies>" n=5');
	assert.equal(mask_of('a b', 'a  b'), null);
	assert.equal(mask_of('a b', 'a b c'), null);
});

test("the server's own host is rewritten, another host kept", () => {
	const at = (host: string) =>
		normalize_text(`{"url":"http://${host}/x"}`, { build_key: '', host });
	assert.equal(at('127.0.0.1:57246'), at('127.0.0.1:57264'));
	assert.notEqual(
		normalize_text('http://example.com/x', { build_key: '', host: '127.0.0.1:1' }),
		'http://<host>/x'
	);
});

test('an app only one tree captured is a difference', () => {
	const base = shot({});
	const next: Shot = { tree: base.tree, apps: {} };
	assert.deepEqual(
		compare(base, next).differences.map((d) => d.detail),
		['only in base']
	);
});

test('two builds that drew the same build key are a difference: blanking it would hide a key that is not random', () => {
	assert.deepEqual(
		shared_keys(shot({ build_key: 'k1' }), shot({ build_key: 'k1' })).map(
			(d) => `${d.kind} ${d.key}: ${d.detail}`
		),
		['app apps/a: both builds drew the same build key']
	);
	assert.deepEqual(shared_keys(shot({ build_key: 'k1' }), shot({ build_key: 'k2' })), []);
	assert.deepEqual(shared_keys(shot({}), { tree: { ref: 'x', dirty: false }, apps: {} }), []);
});

test("a build's key is read from its handoff, and a handoff with no key to blank is refused", () => {
	const key = 'a1'.repeat(32);
	assert.equal(build_key_of(JSON.stringify({ hosts: [], build_key: key })), key);
	for (const handoff of [{}, { build_key: '' }, { build_key: 7 }, { build_key: 'short' }, null])
		assert.throws(() => build_key_of(JSON.stringify(handoff)), /no build key/);
});

test('the blob store gives back what it was given, under its content hash', () => {
	const dir = mkdtempSync(join(tmpdir(), 'old-new-'));
	try {
		const blobs = new Blobs(dir);
		const sha = blobs.put('héllo');
		assert.equal(sha, blobs.put('héllo'));
		assert.equal(blobs.get(sha), 'héllo');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a package's own built code and the server chunks that bundle it are library code, never the app's output", () => {
	const dist = '/repo/.oldnew/tree/packages/core/dist/policies.js';
	assert.equal(library_code({ kind: 'module', key: dist }), true);
	assert.equal(library_code({ kind: 'file', key: 'server/chunks/cache.js' }), true);
	// what the app ships and serves always counts
	assert.equal(
		library_code({ kind: 'module', key: '/repo/apps/palaestra/src/routes/+page.svelte' }),
		false
	);
	assert.equal(library_code({ kind: 'file', key: 'client/_app/immutable/entry/start.js' }), false);
	assert.equal(library_code({ kind: 'file', key: 'prerendered/pages/index.html' }), false);
	assert.equal(library_code({ kind: 'route', key: '/' }), false);
	assert.equal(library_code({ kind: 'app', key: 'apps/one-island' }), false);
});

test('the check runs when started: an unknown app is refused before anything is built', () => {
	// a check whose entry runs nothing exits 0 and proves nothing (it once lost its main block)
	const run = spawnSync(
		process.execPath,
		[join(import.meta.dirname, 'old-new.ts'), '--apps', 'no-such-app'],
		{
			encoding: 'utf8'
		}
	);
	assert.notEqual(run.status, 0);
	assert.match(run.stderr, /--apps: known apps are apps\/palaestra/);
});
