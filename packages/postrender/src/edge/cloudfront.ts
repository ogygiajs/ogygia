/**
 * The CloudFront Functions generator (§8.3): one file, no imports beyond the runtime's own
 * `cloudfront` and `crypto` modules, at most `CLOUDFRONT_CODE_BYTES`.
 */
import { CLOUDFRONT_MAX_WALK, LOG_RECORD_BYTES } from '../defaults.ts';
import { route_group } from '../kvs.ts';
import { OgygiaError } from '../messages.ts';
import {
	HASH_FNV,
	og_bound,
	og_bound_to,
	og_cookie,
	og_enc,
	og_key,
	og_member,
	og_record,
	og_resource,
	og_route,
	og_store_key,
	og_stripped,
	og_viewer_request,
	og_viewer_response,
	og_walk
} from './cloudfront-runtime.ts';

/** CloudFront's function code limit (§22). */
const CLOUDFRONT_CODE_BYTES = 10_240;

export interface CloudfrontFunctionOptions {
	event: 'viewer-request' | 'viewer-response';
	app: string;
	kvsArn?: string;
	/** Default `CLOUDFRONT_MAX_WALK`. */
	maxWalk?: number;
	/** Interpreter source text (one file, no imports), by program kind. */
	programs?: Readonly<Record<string, string>>;
	/** Entry reader source text, by cookie name. */
	entries?: Readonly<Record<string, string>>;
	strip?: readonly string[];
	/** Kit's route list, for route nodes (R10). */
	routes?: readonly string[];
}

const REQUEST_PARTS = {
	og_enc,
	og_store_key,
	og_stripped,
	og_resource,
	og_key,
	og_bound,
	og_bound_to,
	og_cookie,
	og_member,
	og_route,
	og_walk,
	HASH_FNV,
	og_record,
	og_viewer_request
};

const escape_re = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A route group's matcher source: `(group)` segments erased, `[]` one segment, `[[]]` an optional
 *  one, `[...]` any rest. Matched in order, so static routes go first. */
function route_matcher(group: string): string {
	const parts: string[] = [];
	for (const seg of group.split('/').filter((s) => s !== '' && !/^\(.*\)$/.test(s))) {
		if (seg === '[...]') parts.push('(?:/.*)?');
		else if (seg === '[[]]') parts.push('(?:/[^/]+)?');
		else parts.push(`/${seg.split('[]').map(escape_re).join('[^/]+')}`);
	}
	return `^${parts.join('') || '/'}/?$`;
}

const weight = (group: string): number =>
	(group.match(/\[\.\.\.\]/g)?.length ?? 0) * 1000 +
	(group.match(/\[\[\]\]/g)?.length ?? 0) * 100 +
	(group.match(/\[\]/g)?.length ?? 0) * 10 -
	group.split('/').length;

const by_weight = (a: string, b: string): number => weight(a) - weight(b) || (a < b ? -1 : 1);

function route_table(routes: readonly string[]): (readonly [string, string])[] {
	const groups = [...new Set(routes.map(route_group))].sort(by_weight);
	return groups.map((g) => [route_matcher(g), g] as const);
}

const table = (src: Readonly<Record<string, string>> | undefined): string =>
	`{${Object.entries(src ?? {})
		.map(([k, v]) => `${JSON.stringify(k)}: (${v})`)
		.join(', ')}}`;

/** The function's source text. Throws `postrender_cloudfront_too_large`, naming its largest parts,
 *  when it is over `CLOUDFRONT_CODE_BYTES`. */
export function cloudfrontFunction(o: CloudfrontFunctionOptions): string {
	const parts: [name: string, text: string][] = [];
	if (o.event === 'viewer-response') {
		parts.push(['egress', String(og_viewer_response)]);
		parts.push(['handler', 'function handler(event) { return og_viewer_response(event); }']);
	} else {
		const cfg = `const CFG = { app: ${JSON.stringify(o.app)}, maxWalk: ${o.maxWalk ?? CLOUDFRONT_MAX_WALK}, strip: ${JSON.stringify(o.strip ?? [])}, routes: ROUTES, programs: PROGRAMS, entries: ENTRIES, logBytes: ${LOG_RECORD_BYTES.cloudfront} };`;
		parts.push(['runtime', "import cf from 'cloudfront';\nimport crypto from 'crypto';"]);
		parts.push(['kvs', `const KVS = cf.kvs(${o.kvsArn ? JSON.stringify(o.kvsArn) : ''});`]);
		parts.push([
			'hash',
			"const HASH = (s) => crypto.createHash('sha256').update(s).digest('base64url');"
		]);
		parts.push(['routes', `const ROUTES = ${JSON.stringify(route_table(o.routes ?? []))};`]);
		parts.push(['programs', `const PROGRAMS = ${table(o.programs)};`]);
		parts.push(['entries', `const ENTRIES = ${table(o.entries)};`]);
		parts.push(['config', cfg]);
		for (const [name, fn] of Object.entries(REQUEST_PARTS)) parts.push([name, String(fn)]);
		parts.push([
			'handler',
			'async function handler(event) { return og_viewer_request(event, (s) => cf.logCustomData(s)); }'
		]);
	}
	const text = `${parts.map((p) => p[1]).join('\n')}\n`;
	const bytes = new TextEncoder().encode(text).length;
	if (bytes > CLOUDFRONT_CODE_BYTES) {
		const largest = parts
			.map(([name, t]) => [name, new TextEncoder().encode(t).length] as const)
			.sort((a, b) => b[1] - a[1])
			.slice(0, 3)
			.map(([name, n]) => `${name} (${n} B)`)
			.join(', ');
		throw new OgygiaError('postrender_cloudfront_too_large', {
			bytes,
			parts: largest
		});
	}
	return text;
}
