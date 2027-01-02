// The old-against-new check's model (old-new.ts runs it): what one tree's output is made into, and how
// two of them are compared. No I/O here but the blob store, so old-new.test.ts can pin every rule.
//
// What is rewritten before comparing, each because it differs between two builds of the SAME source
// (both trees build at one path, so no path is):
//   - the build key → `<build-key>` (the compiler draws 32 random bytes per build, on purpose; read from
//     the build's own og-server-handoff.json, so only that exact value is rewritten. Two builds that
//     drew the same one are a difference);
//   - a response's mark → `<response-mark>` (core draws 12 random bytes per response on purpose:
//     server/response-mark.ts; the value is read from its own `data-og-mark` attribute);
//   - the order of Kit's remote-function entries in its server manifest (Kit lists them in the order
//     its parallel transform found them; the lines are sorted, none is rewritten);
//   - the server's own `host:port` → `<host>` (each serve takes a free port, and Kit's page data holds
//     the URL it was asked at).
// Every route is asked twice. Where the two answers differ (a random instance id, a render counter),
// only the tokens (runs of letters, digits, `_` and `-`) that differed between them, in either tree,
// are masked as `<varies>`, and everything else is compared; an answer whose shape changes between
// two asks is skipped, and listed.
// Response headers: `date` and the connection's own headers are dropped; `content-length` is dropped
// because the body it measures is compared byte for byte; an `etag` that is Kit's hash of the body as
// sent (which holds the response mark) becomes `<hash of the body>`, the body being compared itself;
// a static file's `last-modified` and its size-mtime `etag` keep the size and lose the file's mtime. Nothing else is rewritten: content hashes
// in file names stay as built, so a change anywhere renames what it touches and shows.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

/** What one build differs in from another build of the same source. */
export interface BuildFacts {
	/** the build's key (`build_key_of`); '' for a text that can hold none */
	build_key: string;
	/** the server's `host:port`, for what it answered */
	host?: string;
}

/** One answer to a request. */
export interface Answer {
	status: number;
	headers: Record<string, string>;
	/** the body's blob */
	body: string;
	error?: string;
}

export interface RouteShot extends Answer {
	/** the same request twice gave the same answer */
	stable: boolean;
	/** where the two answers parted, when they did */
	unstable_at?: string;
	/** the second answer, when it was not the first */
	second?: Answer;
}

export interface AppShot {
	/** the sha256 of the build's own random key */
	build_key: string;
	/** Kit's output (`client`, `server`, `prerendered`), path → blob */
	files: Record<string, string>;
	/** every module after every transform, `<environment> <id>` → its blobs (sorted, comma-joined:
	 *  a module transformed twice with different results lists both) */
	modules: Record<string, string>;
	routes: Record<string, RouteShot>;
	/** the crawl stopped at its cap */
	capped: boolean;
}

export interface Shot {
	tree: { ref: string; dirty: boolean };
	apps: Record<string, AppShot>;
}

export interface Difference {
	app: string;
	kind: 'app' | 'file' | 'module' | 'route';
	key: string;
	detail: string;
	/** blobs, for an excerpt */
	base?: string;
	next?: string;
	/** where they part, when the comparator already knows */
	excerpt?: string;
}

export interface Skipped {
	app: string;
	url: string;
	why: string;
}

export interface Comparison {
	differences: Difference[];
	skipped: Skipped[];
	/** routes compared past the tokens that change per request */
	varying: Array<{ app: string; url: string; tokens: number }>;
	counts: { files: number; modules: number; routes: number };
}

const MARK_RE = /data-og-mark="([0-9a-f]+)"/g;
const REMOTE_ENTRY_RE =
	/^\t+'[\w-]+': __memo\(\(\) => import\('\.\/chunks\/remote-[\w-]+\.js'\)\),?$/;
const DROPPED_HEADERS = new Set([
	'date',
	'connection',
	'keep-alive',
	'transfer-encoding',
	'content-length'
]);
const SIZE_MTIME_ETAG_RE = /^W\/"(\d+)-\d+"$/;

/** A build's own key, from the text of its og-server-handoff.json. Without one nothing could be
 *  blanked, and the two builds' keys would read as a change. */
export function build_key_of(handoff: string): string {
	const key = (JSON.parse(handoff) as { build_key?: unknown } | null)?.build_key;
	if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key))
		throw new Error('og-server-handoff.json holds no build key (64 hex digits) to blank');
	return key;
}

/** One build's text as the comparison sees it (the header says what is rewritten, and why). */
export function normalize_text(text: string, build: BuildFacts): string {
	let out = build.host ? text.split(build.host).join('<host>') : text;
	if (build.build_key) out = out.split(build.build_key).join('<build-key>');
	for (const mark of new Set([...out.matchAll(MARK_RE)].map((m) => m[1])))
		out = out.split(mark).join('<response-mark>');
	return sort_remote_entries(out);
}

function sort_remote_entries(text: string): string {
	if (!text.includes("__memo(() => import('./chunks/remote-")) return text;
	const lines = text.split('\n');
	for (let i = 0; i < lines.length; i++) {
		if (!REMOTE_ENTRY_RE.test(lines[i])) continue;
		let end = i;
		while (end + 1 < lines.length && REMOTE_ENTRY_RE.test(lines[end + 1])) end++;
		// the last entry may lack its comma: sort without, then give every entry but the last one back
		const run = lines
			.slice(i, end + 1)
			.map((l) => l.replace(/,$/, ''))
			.sort();
		const last_had_comma = lines[end].endsWith(',');
		lines.splice(
			i,
			run.length,
			...run.map((l, k) => (k < run.length - 1 || last_had_comma ? `${l},` : l))
		);
		i = end;
	}
	return lines.join('\n');
}

/** A response's headers as the comparison sees them; `set-cookie` keeps every value, in order.
 *  `body_etag`: Kit's hash of the body as it was sent. */
export function normalize_headers(
	entries: Array<[string, string]>,
	build: BuildFacts,
	body_etag?: string
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [raw_name, value] of entries) {
		const name = raw_name.toLowerCase();
		if (DROPPED_HEADERS.has(name)) continue;
		let v = normalize_text(value, build);
		if (name === 'last-modified') v = '<file mtime>';
		if (name === 'etag') {
			const weak = v.startsWith('W/') ? 'W/' : '';
			if (body_etag !== undefined && v === `${weak}"${body_etag}"`)
				v = `${weak}"<hash of the body>"`;
			else v = v.replace(SIZE_MTIME_ETAG_RE, 'W/"$1-<file mtime>"');
		}
		out[name] = name in out ? `${out[name]}\n${v}` : v;
	}
	return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** Text if the bytes are UTF-8, else null (compared as bytes). */
export function as_text(bytes: Uint8Array): string | null {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return null; // not UTF-8: the caller hashes the bytes as they are
	}
}

/** The paths a page links to on its own origin, outside Kit's immutable assets: links, forms, and
 *  any attribute that holds a root path (a deferred region's address is one). In page order. */
export function links_in(html: string): string[] {
	const seen = new Set<string>();
	for (const m of html.matchAll(/\s[\w:-]+="(\/(?!\/)[^"]*)"/g)) {
		const path = m[1].replaceAll('&amp;', '&').replaceAll('&quot;', '"').replace(/#.*$/, '');
		if (path && !path.startsWith('/_app/') && !path.startsWith('/@')) seen.add(path);
	}
	return [...seen];
}

/** The route paths a Kit app's `src/routes` serves without a parameter, from its folder names. */
export function static_routes(route_dirs: string[]): string[] {
	const out = new Set<string>();
	for (const dir of route_dirs) {
		const segments = dir.split('/').filter(Boolean);
		if (segments.some((s) => s.includes('['))) continue;
		out.add(`/${segments.filter((s) => !/^\(.*\)$/.test(s)).join('/')}`);
	}
	return [...out].sort();
}

/** Where `a` and `b` part: the line number and both lines, cut around the first differing column. */
export function first_difference(a: string, b: string): string {
	const la = a.split('\n');
	const lb = b.split('\n');
	let i = 0;
	while (i < la.length && i < lb.length && la[i] === lb[i]) i++;
	if (i === la.length && i === lb.length) return 'identical';
	const x = la[i] ?? '<end>';
	const y = lb[i] ?? '<end>';
	let col = 0;
	while (col < x.length && col < y.length && x[col] === y[col]) col++;
	const from = Math.max(0, col - 80);
	const cut = (s: string) =>
		`${from > 0 ? '…' : ''}${s.slice(from, col + 160)}${s.length > col + 160 ? '…' : ''}`;
	return dedent`
		line ${i + 1}, column ${col + 1}:
		  base: ${cut(x)}
		  new:  ${cut(y)}
	`;
}

function compare_maps(
	app: string,
	kind: 'file' | 'module',
	base: Record<string, string>,
	next: Record<string, string>,
	out: Difference[]
): number {
	const keys = [...new Set([...Object.keys(base), ...Object.keys(next)])].sort();
	for (const key of keys) {
		const b = base[key];
		const n = next[key];
		if (b === n) continue;
		if (b === undefined) out.push({ app, kind, key, detail: 'only in new', next: n });
		else if (n === undefined) out.push({ app, kind, key, detail: 'only in base', base: b });
		else out.push({ app, kind, key, detail: 'content differs', base: b, next: n });
	}
	return keys.length;
}

/** How two answers to one route part (`null`: they do not), the body last: `a` and `b` name them. */
export function route_detail(
	x: Omit<RouteShot, 'stable'>,
	y: Omit<RouteShot, 'stable'>,
	[a, b] = ['base', 'new']
): string | null {
	if (x.error !== y.error) return `error: ${a} ${x.error ?? 'none'}, ${b} ${y.error ?? 'none'}`;
	if (x.status !== y.status) return `status: ${a} ${x.status}, ${b} ${y.status}`;
	const names = [...new Set([...Object.keys(x.headers), ...Object.keys(y.headers)])].sort();
	for (const name of names)
		if (x.headers[name] !== y.headers[name])
			return `header ${name}: ${a} ${JSON.stringify(x.headers[name] ?? null)}, ${b} ${JSON.stringify(y.headers[name] ?? null)}`;
	if (x.body !== y.body) return 'body differs';
	return null;
}

const TOKEN_SPLIT_RE = /([^\w-]+)/;

/** The tokens of `x` and `y` that differ, by position; `null` when they have different shapes. */
export function mask_of(x: string, y: string): Set<number> | null {
	const a = x.split(TOKEN_SPLIT_RE);
	const b = y.split(TOKEN_SPLIT_RE);
	if (a.length !== b.length) return null;
	const out = new Set<number>();
	for (let i = 0; i < a.length; i++) {
		if (a[i] === b[i]) continue;
		if (i % 2) return null; // a separator differs: not the same shape
		out.add(i);
	}
	return out;
}

/** `text` with the tokens at `mask` written `<varies>`. */
export function masked(text: string, mask: Set<number>): string {
	return text
		.split(TOKEN_SPLIT_RE)
		.map((t, i) => (mask.has(i) ? '<varies>' : t))
		.join('');
}

type Agreement = { same: true; tokens: number } | { same: false; skip?: string; excerpt: string };

/** Two texts per tree, each asked twice: equal past the tokens that changed between asks? */
function agree([b1, b2]: [string, string], [n1, n2]: [string, string]): Agreement {
	const mb = mask_of(b1, b2);
	const mn = mask_of(n1, n2);
	if (!mb || !mn)
		return {
			same: false,
			skip: `${mb ? 'new' : 'base'}'s two answers differ in shape`,
			excerpt: ''
		};
	const mask = new Set([...mb, ...mn]);
	const x = masked(b1, mask);
	const y = masked(n1, mask);
	return x === y
		? { same: true, tokens: mask.size }
		: { same: false, excerpt: first_difference(x, y) };
}

/** The apps whose two builds drew one build key: it is random per build, so blanking it would hide
 *  that it no longer is. */
export function shared_keys(base: Shot, next: Shot): Difference[] {
	return Object.keys(base.apps)
		.filter((app) => base.apps[app].build_key === next.apps[app]?.build_key)
		.map((app) => ({ app, kind: 'app', key: app, detail: 'both builds drew the same build key' }));
}

/** Every way `next` differs from `base`. `read` gives a blob's text (a route that answered two ways is
 *  compared by its text). A route that cannot be compared is skipped, with why, and listed. */
export function compare(
	base: Shot,
	next: Shot,
	read: { base: (sha: string) => string; next: (sha: string) => string } = {
		base: (sha) => sha,
		next: (sha) => sha
	}
): Comparison {
	const differences: Difference[] = [];
	const skipped: Skipped[] = [];
	const varying: Comparison['varying'] = [];
	const counts = { files: 0, modules: 0, routes: 0 };
	for (const app of [...new Set([...Object.keys(base.apps), ...Object.keys(next.apps)])].sort()) {
		const b = base.apps[app];
		const n = next.apps[app];
		if (!b || !n) {
			differences.push({ app, kind: 'app', key: app, detail: b ? 'only in base' : 'only in new' });
			continue;
		}
		counts.files += compare_maps(app, 'file', b.files, n.files, differences);
		counts.modules += compare_maps(app, 'module', b.modules, n.modules, differences);
		for (const url of [...new Set([...Object.keys(b.routes), ...Object.keys(n.routes)])].sort()) {
			const br = b.routes[url];
			const nr = n.routes[url];
			counts.routes++;
			if (!br || !nr) {
				differences.push({
					app,
					kind: 'route',
					key: url,
					detail: br ? 'only in base' : 'only in new'
				});
				continue;
			}
			if (br.stable && nr.stable) {
				const detail = route_detail(br, nr);
				if (detail)
					differences.push({ app, kind: 'route', key: url, detail, base: br.body, next: nr.body });
				continue;
			}
			const b2 = br.second ?? br;
			const n2 = nr.second ?? nr;
			const flat = (a: Answer) => ({ ...a, headers: {}, body: '' });
			const shape_b = route_detail(flat(br), flat(b2), ['first', 'second']);
			const shape_n = route_detail(flat(nr), flat(n2), ['first', 'second']);
			if (shape_b || shape_n) {
				skipped.push({
					app,
					url,
					why: `${shape_b ? 'base' : 'new'} answered it with ${shape_b ?? shape_n}`
				});
				continue;
			}
			const shape = route_detail(flat(br), flat(nr));
			if (shape) {
				differences.push({ app, kind: 'route', key: url, detail: shape });
				continue;
			}
			let tokens = 0;
			let parted: { detail: string; excerpt: string } | null = null;
			let skip: string | null = null;
			const names = [...new Set([br, b2, nr, n2].flatMap((a) => Object.keys(a.headers)))].sort();
			const parts: Array<[string, [string, string], [string, string]]> = names.map((name) => [
				`header ${name}`,
				[br.headers[name] ?? '', b2.headers[name] ?? ''],
				[nr.headers[name] ?? '', n2.headers[name] ?? '']
			]);
			parts.push([
				'body',
				[read.base(br.body), read.base(b2.body)],
				[read.next(nr.body), read.next(n2.body)]
			]);
			for (const [what, bs, ns] of parts) {
				const r = agree(bs, ns);
				if (r.same) tokens += r.tokens;
				else if (r.skip) skip ??= `${what}: ${r.skip}`;
				else
					parted ??= {
						detail: `${what} differs (past the tokens that vary per request)`,
						excerpt: r.excerpt
					};
			}
			if (parted) differences.push({ app, kind: 'route', key: url, ...parted });
			else if (skip) skipped.push({ app, url, why: skip });
			else varying.push({ app, url, tokens });
		}
	}
	return { differences, skipped, varying, counts };
}

/** A content-addressed store of gzipped blobs under `dir`. */
export class Blobs {
	readonly dir: string;
	constructor(dir: string) {
		this.dir = dir;
		mkdirSync(dir, { recursive: true });
	}
	put(content: string | Uint8Array): string {
		const sha = createHash('sha256').update(content).digest('hex');
		const file = join(this.dir, sha);
		if (!existsSync(file)) writeFileSync(file, gzipSync(content));
		return sha;
	}
	get(sha: string): string {
		return gunzipSync(readFileSync(join(this.dir, sha))).toString('utf8');
	}
}

/** A difference in a package's own built code, or in the server output that bundles it: the
 *  libraries' code, not the app's output. What an app ships and serves (client and prerendered
 *  files, every response, the transform of its own modules) never counts here. */
export function library_code(d: Pick<Difference, 'kind' | 'key'>): boolean {
	if (d.kind === 'module') return /\/packages\/[^/]+\/dist\//.test(d.key);
	return d.kind === 'file' && d.key.startsWith('server/');
}
