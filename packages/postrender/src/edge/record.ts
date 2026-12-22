/**
 * The log record (§7.9, §17.9): one bounded line per visitor request, written by each edge half
 * into its CDN's log field and read back by the views ingest. The only path from an edge hit to a
 * view: no edge half sends anything to origin out of band.
 */
import { LOG_PATH_CHARS, LOG_UA_CHARS } from '../defaults.ts';
import type { EdgeCache } from './walk.ts';

export type LogError =
	| 'key_ignored'
	| 'strip_conflict'
	| 'throw'
	| 'budget'
	| 'left'
	| 'include_refused';

export interface LogFields {
	/** `normaliseRid` of the CDN's request id; null where the half cannot read one (Akamai). */
	readonly rid: string | null;
	readonly kind: 'page' | 'hole';
	/** Written where the half knows its own result (Cloudflare); else the CDN's own field decides. */
	readonly cache?: EdgeCache;
	readonly depth: number;
	readonly vid: string | null;
	/** The request's Sec-Purpose, as sent. */
	readonly purpose?: string | null;
	/** og-a, only when the walk used an entry source. */
	readonly a: string | null;
	/** og-key; optional for the ingest. */
	readonly key: string | null;
	/** left: the visitor cancelled before the stitched body ended; include_refused: an include
	 *  outside the hole endpoint. */
	readonly error: LogError | null;
	/** Page records only: the hole records this invocation wrote (Cloudflare). */
	readonly n?: number;
	readonly path?: string;
	readonly status?: number;
	readonly ua?: string | null;
	readonly at?: number;
}

/** The record's prefix, its format version. */
export const RECORD_PREFIX = 'og1';

const CACHES: readonly EdgeCache[] = ['hit', 'stale', 'origin', 'bypass', 'error'];
const ERRORS: readonly LogError[] = [
	'key_ignored',
	'strip_conflict',
	'throw',
	'budget',
	'left',
	'include_refused'
];

type Field = readonly [name: string, value: string];

const field = (name: string, value: string | number | null | undefined): Field[] =>
	value === null || value === undefined ? [] : [[name, String(value)]];

const join = (fields: readonly Field[]): string =>
	[RECORD_PREFIX, ...fields.map(([k, v]) => `${k}=${encodeURIComponent(v)}`)].join('&');

/**
 * 'og1' then '&'-joined URL-encoded fields. `ua` is clipped to LOG_UA_CHARS first. Fields that
 * still do not fit `maxBytes` are dropped in this order: `key`; then `purpose` (setting `t=1` when
 * it was set); then `a` (setting `t=1`). A `path` over LOG_PATH_CHARS sets `t=1`. `rid`, `vid` and
 * `kind` are never dropped. The result never exceeds `maxBytes`, and it never throws.
 */
export function logRecord(f: LogFields, maxBytes: number): string {
	let t = false;
	let path = f.path;
	if (path !== undefined && path.length > LOG_PATH_CHARS) {
		path = path.slice(0, LOG_PATH_CHARS);
		t = true;
	}
	const ua = f.ua?.slice(0, LOG_UA_CHARS);
	let key = f.key;
	let purpose = f.purpose;
	let a = f.a;
	const build = (): Field[] => [
		...field('rid', f.rid),
		['kind', f.kind],
		...field('cache', f.cache),
		['depth', String(f.depth)],
		...field('vid', f.vid),
		...field('p', purpose),
		...field('a', a),
		...field('t', t ? 1 : null),
		...field('key', key),
		...field('e', f.error),
		...field('n', f.n),
		...field('path', path),
		...field('status', f.status),
		...field('ua', ua),
		...field('at', f.at)
	];
	let out = join(build());
	if (out.length > maxBytes && key !== null) {
		key = null;
		out = join(build());
	}
	if (out.length > maxBytes && purpose != null) {
		purpose = null;
		t = true;
		out = join(build());
	}
	if (out.length > maxBytes && a !== null) {
		a = null;
		t = true;
		out = join(build());
	}
	if (out.length <= maxBytes) return out;
	// the last step: drop trailing fields that are not rid, kind or vid, then cut whole fields
	t = true;
	const keep = new Set(['rid', 'kind', 'vid', 't']);
	const fields = build();
	while (join(fields).length > maxBytes) {
		const i = fields.findLastIndex(([k]) => !keep.has(k));
		if (i < 0) break;
		fields.splice(i, 1);
	}
	out = join(fields);
	if (out.length <= maxBytes) return out;
	// rid, kind and vid alone are over the cap (a cap below ~100 bytes): cut, never past it
	const cut = out.slice(0, Math.max(0, maxBytes));
	return cut.replace(/%[0-9A-F]?$/, '');
}

/** Reads a record; null when the line is not one. `truncated` is `t=1`. */
export function parseLogRecord(s: string): (LogFields & { readonly truncated: boolean }) | null {
	const parts = s.split('&');
	if (parts[0] !== RECORD_PREFIX) return null;
	const got = new Map<string, string>();
	for (const p of parts.slice(1)) {
		const eq = p.indexOf('=');
		if (eq <= 0) return null;
		try {
			got.set(p.slice(0, eq), decodeURIComponent(p.slice(eq + 1)));
			// oxlint-disable-next-line ogygia/no-silent-failures -- a malformed escape: not a record this function wrote
		} catch {
			return null;
		}
	}
	const kind = got.get('kind');
	const depth = Number(got.get('depth'));
	if ((kind !== 'page' && kind !== 'hole') || !Number.isInteger(depth) || depth < 0) return null;
	const cache = got.get('cache') as EdgeCache | undefined;
	if (cache !== undefined && !CACHES.includes(cache)) return null;
	const error = got.get('e') as LogError | undefined;
	if (error !== undefined && !ERRORS.includes(error)) return null;
	const num = (k: string): number | undefined => {
		const v = got.get(k);
		return v === undefined || !/^\d{1,15}$/.test(v) ? undefined : Number(v);
	};
	return {
		rid: got.get('rid') ?? null,
		kind,
		...(cache === undefined ? {} : { cache }),
		depth,
		vid: got.get('vid') ?? null,
		purpose: got.get('p') ?? null,
		a: got.get('a') ?? null,
		key: got.get('key') ?? null,
		error: error ?? null,
		...(num('n') === undefined ? {} : { n: num('n') }),
		...(got.has('path') ? { path: got.get('path') } : {}),
		...(num('status') === undefined ? {} : { status: num('status') }),
		...(got.has('ua') ? { ua: got.get('ua') } : {}),
		...(num('at') === undefined ? {} : { at: num('at') }),
		truncated: got.get('t') === '1'
	};
}

/** Lower-case; cut at the first '-' (Cf-Ray carries "-<colo>"). The same function at the edge, at
 *  origin (og-rid) and in the receiver, so the ids compare equal. */
export function normaliseRid(raw: string): string {
	const lower = raw.trim().toLowerCase();
	const dash = lower.indexOf('-');
	return dash < 0 ? lower : lower.slice(0, dash);
}
