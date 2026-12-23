/**
 * Views at the edge (§17.9): each target's reading of its CDN's log lines, and the receiver that
 * turns a batch of them into core's `EdgeHit`s. An edge hit never reaches origin; the CDN's own log
 * is the only way one is counted, and nothing on a request path reaches the ingest.
 *
 * The record (`og1&…`, `edge/record.ts`) carries identity, never values: core recomputes each
 * view. The CDN's own fields give what the record leaves out (path, status, user agent, time),
 * except on Cloudflare, where the record is the only line.
 *
 * @packageDocumentation
 */
import { clock } from '@ogygia/machine';
import {
	LOG_GAP_MIN_RATIO,
	LOG_GAP_WINDOW_MS,
	LOG_GAP_MAX_RIDS,
	LOG_RECORD_BYTES
} from './defaults.ts';
import { normaliseRid, parseLogRecord, type LogError } from './edge/record.ts';
import type { EdgeHit, LogCaps, ParsedLine, ViewDrop } from './types.ts';

/** What the CDN's own log fields say about a line, beside the record. */
export interface CdnFields {
	/** `hit | stale | origin`, or why the line is not a view; undefined: the record's own. */
	readonly cache?: EdgeHit['cache'] | 'bypass' | 'error';
	readonly path?: string;
	readonly host?: string;
	readonly status?: number;
	readonly ua?: string;
	/** Epoch ms. */
	readonly at?: number;
	/** The CDN's request id, where the target's ids come from the log (`requestId: 'cdn'`). */
	readonly id?: string;
}

const NOT_SEEN: ReadonlySet<LogError> = new Set(['throw', 'include_refused']);

/**
 * One record and the CDN's fields → one `EdgeHit`, or why it is none. `record` is the `og1` line
 * the edge half wrote; null when the line carries none.
 */
export function hit_of(record: string | null, cdn: CdnFields): ParsedLine {
	if (record === null || record === '') return { ok: false, drop: 'no_record' };
	const r = parseLogRecord(record);
	if (r === null) return { ok: false, drop: 'unparsed' };
	if (r.error !== null && NOT_SEEN.has(r.error)) return { ok: false, drop: 'error' };
	const cache = cdn.cache ?? r.cache;
	if (cache === undefined) return { ok: false, drop: 'unparsed' };
	if (cache === 'bypass') return { ok: false, drop: 'bypass' };
	if (cache === 'error') return { ok: false, drop: 'error' };
	const id = r.rid !== null ? normaliseRid(r.rid) : cdn.id;
	const path = cdn.path ?? r.path;
	const at = cdn.at ?? r.at;
	if (id === undefined || id === '' || path === undefined || at === undefined)
		return { ok: false, drop: 'unparsed' };
	const cookies: { 'og-vid'?: string; 'og-a'?: string } = {};
	if (r.vid !== null) cookies['og-vid'] = r.vid;
	if (r.a !== null) cookies['og-a'] = r.a;
	return {
		ok: true,
		hit: {
			path,
			kind: r.kind,
			purpose: null,
			secPurpose: r.purpose ?? null,
			status: cdn.status ?? r.status ?? 200,
			...(r.key !== null ? { ogKey: r.key } : {}),
			cache,
			...(r.truncated ? { truncated: true } : {}),
			cookies,
			userAgent: cdn.ua ?? r.ua ?? '',
			at,
			id,
			...(cdn.host !== undefined ? { host: cdn.host } : {})
		}
	};
}

// @why Cloudflare's `http_requests` dataset names a Worker's own Cache API lookup and fetch by these `ClientRequestSource` values (§22, unverified) (test: test/views.test.ts › a Workers Cache API lookup record is never ingested)
const CLOUDFLARE_SUBREQUESTS: ReadonlySet<string> = new Set([
	'edgeWorkerCacheAPI',
	'edgeWorkerFetch'
]);

const json_of = (line: string): Record<string, unknown> | null => {
	if (!line.startsWith('{')) return null;
	try {
		const v: unknown = JSON.parse(line);
		return typeof v === 'object' && v !== null && !Array.isArray(v)
			? (v as Record<string, unknown>)
			: null;
		// oxlint-disable-next-line ogygia/no-silent-failures -- not JSON: the caller drops the line as `unparsed`
	} catch {
		return null;
	}
};

/**
 * Cloudflare (Workers Trace Events Logpush): one line is one invocation, its `Logs` the Worker's
 * `console.log` lines, the page record first. `lines` splits it into its records; an `http_requests`
 * line is dropped: a Worker's Cache API lookup or fetch as `subrequest`, a visitor's as `no_record`
 * (it carries no record). The field names (`Logs[].Message`, `ClientRequestSource`) are
 * UNVERIFIED (§24.5).
 */
export const cloudflare_log: LogCaps = {
	recordBytes: LOG_RECORD_BYTES.cloudflare,
	requestId: 'record',
	lines(line) {
		const j = json_of(line);
		if (j === null || !Array.isArray(j.Logs)) return [line];
		const out: string[] = [];
		for (const log of j.Logs as { Message?: unknown }[]) {
			const m = log?.Message;
			for (const s of Array.isArray(m) ? m : [m])
				if (typeof s === 'string' && s.startsWith('og1')) out.push(s);
		}
		return out;
	},
	parse(line) {
		if (line.startsWith('og1')) return hit_of(line, {});
		const j = json_of(line);
		if (j === null) return { ok: false, drop: 'unparsed' };
		const source = j.ClientRequestSource;
		if (typeof source === 'string')
			return { ok: false, drop: CLOUDFLARE_SUBREQUESTS.has(source) ? 'subrequest' : 'no_record' };
		return { ok: false, drop: 'no_record' };
	}
};

function cache_of_cloudfront_result(result: string | undefined): CdnFields['cache'] | null {
	if (result === 'Hit') return 'hit';
	if (result === 'Miss' || result === 'RefreshHit') return 'origin';
	// @why CloudFront's other `x-edge-result-type` values are Error, LimitExceeded, CapacityExceeded, Redirect and a stale serve's type (unverified) (test: test/views.test.ts › a CloudFront real-time log line is one view, its fields from the log and its identity from the record)
	return 'error';
}

/**
 * CloudFront real-time logs (Kinesis): one tab-separated line per request, its fields in the order
 * the real-time log configuration lists them, which `fields` gives. The record is the field that
 * starts `og1` (the function's `cf.logCustomData()`); a line with none is a CloudFront fetch the
 * function did not log (`no_record`). Field names follow the real-time log reference; whether the
 * custom data field is delivered as written is UNVERIFIED (§24.5).
 */
export function cloudfront_log(fields: readonly string[]): LogCaps {
	const at = (name: string) => fields.indexOf(name);
	const i = {
		time: at('timestamp'),
		host: at('cs-host'),
		path: at('cs-uri-stem'),
		status: at('sc-status'),
		ua: at('cs-user-agent'),
		result: at('x-edge-result-type')
	};
	return {
		recordBytes: LOG_RECORD_BYTES.cloudfront,
		requestId: 'record',
		parse(line) {
			const cols = line.split('\t');
			const record = cols.find((c) => c.startsWith('og1')) ?? null;
			if (record === null) return { ok: false, drop: 'no_record' };
			const cache = cache_of_cloudfront_result(cols[i.result]);
			if (cache === null) return { ok: false, drop: 'unparsed' };
			// @why a CloudFront real-time log's `timestamp` is epoch seconds with milliseconds, `1700000000.123` (test: test/views.test.ts › a CloudFront real-time log line is one view, its fields from the log and its identity from the record)
			const t = Number(cols[i.time]);
			const ua = cols[i.ua];
			return hit_of(record, {
				cache,
				...(i.path >= 0 && cols[i.path] ? { path: cols[i.path] } : {}),
				...(i.host >= 0 && cols[i.host] ? { host: cols[i.host] } : {}),
				...(i.status >= 0 && cols[i.status] ? { status: Number(cols[i.status]) } : {}),
				...(ua ? { ua: decodeURIComponent_safe(ua) } : {}),
				...(Number.isFinite(t) && t > 0 ? { at: Math.round(t * 1000) } : {})
			});
		}
	};
}

const decodeURIComponent_safe = (s: string): string => {
	try {
		return decodeURIComponent(s);
		// oxlint-disable-next-line ogygia/no-silent-failures -- a user agent with a stray `%` is kept as logged
	} catch {
		return s;
	}
};

function cache_of_akamai_status(status: string | undefined): CdnFields['cache'] {
	if (status === '1') return 'hit';
	if (status === '0') return 'origin';
	return 'error';
}

/**
 * Akamai DataStream 2 (JSON lines): `cacheStatus` `1` a hit, `0` origin; `reqId` the id (no
 * EdgeWorker reads a request id, so the record has none); the record in the custom field that logs
 * `PMUSER_OG_VIEW`. The field names (`reqId`, `cacheStatus`, `reqPath`, `reqHost`, `statusCode`,
 * `UA`, `reqTimeSec`, `customField`) are UNVERIFIED (§24.5).
 */
export const akamai_log: LogCaps = {
	recordBytes: LOG_RECORD_BYTES.akamai,
	requestId: 'cdn',
	parse(line) {
		const j = json_of(line);
		if (j === null) return { ok: false, drop: 'unparsed' };
		const custom = typeof j.customField === 'string' ? j.customField : '';
		const record = custom.split(/[\s;]/).find((s) => s.startsWith('og1')) ?? null;
		const str = (k: string) =>
			typeof j[k] === 'string' || typeof j[k] === 'number' ? String(j[k]) : undefined;
		const t = Number(str('reqTimeSec'));
		const path = str('reqPath');
		return hit_of(record, {
			cache: cache_of_akamai_status(str('cacheStatus')),
			...(str('reqId') ? { id: str('reqId')! } : {}),
			...(path !== undefined ? { path: path.startsWith('/') ? path : `/${path}` } : {}),
			...(str('reqHost') ? { host: str('reqHost')! } : {}),
			...(str('statusCode') ? { status: Number(str('statusCode')) } : {}),
			...(str('UA') ? { ua: decodeURIComponent_safe(str('UA')!) } : {}),
			...(Number.isFinite(t) && t > 0 ? { at: Math.round(t * 1000) } : {})
		});
	}
};

const page_rid_of_hole_rid = (id: string): string | null => {
	const dot = id.lastIndexOf('.i');
	return dot > 0 && /^\d+$/.test(id.slice(dot + 2)) ? id.slice(0, dot) : null;
};

/**
 * The records one batch is missing (§17.9 step 1), from the records found in it, whether or not
 * each became a view (a hole record whose include fell back was found, not lost): each page
 * record's `n` (the hole records its Cloudflare invocation wrote) less the hole records found for
 * it, and one for each page whose hole records arrived without its own record.
 */
export function lost_of(
	found: readonly { readonly rid: string; readonly kind: 'page' | 'hole'; readonly n?: number }[]
): number {
	const pages = new Map<string, number | undefined>();
	const holes = new Map<string, number>();
	for (const r of found) {
		const page = r.kind === 'hole' ? page_rid_of_hole_rid(r.rid) : null;
		if (page === null) pages.set(r.rid, r.n);
		else holes.set(page, (holes.get(page) ?? 0) + 1);
	}
	let lost = 0;
	for (const [page, n] of pages)
		if (n !== undefined) lost += Math.max(0, n - (holes.get(page) ?? 0));
	for (const page of holes.keys()) if (!pages.has(page)) lost += 1;
	return lost;
}

/** One batch of log lines read: the hits in it, why each other line is none, and the records the
 *  delivery lost (§17.9 steps 1, 3 and 7). */
export interface ReadBatch {
	readonly hits: readonly EdgeHit[];
	readonly dropped: Partial<Record<ViewDrop, number>>;
	readonly lost: number;
}

/** `store.views()`'s reading of one batch by its target's `LogCaps` (none: every line `unparsed`). */
export function read_log_batch(lines: readonly string[], log: LogCaps | undefined): ReadBatch {
	const dropped: Partial<Record<ViewDrop, number>> = {};
	const hits: EdgeHit[] = [];
	const found_viewed_or_dropped: { rid: string; kind: 'page' | 'hole'; n?: number }[] = [];
	for (const raw of lines) {
		for (const line of log?.lines?.(raw) ?? [raw]) {
			const rec = line.startsWith('og1') ? parseLogRecord(line) : null;
			if (rec?.rid != null)
				found_viewed_or_dropped.push({
					rid: normaliseRid(rec.rid),
					kind: rec.kind,
					...(rec.n === undefined ? {} : { n: rec.n })
				});
			const parsed: ParsedLine = log?.parse(line) ?? { ok: false, drop: 'unparsed' };
			if (!parsed.ok) dropped[parsed.drop] = (dropped[parsed.drop] ?? 0) + 1;
			else hits.push(parsed.hit);
		}
	}
	return { hits, dropped, lost: lost_of(found_viewed_or_dropped) };
}

/** Hands a batch to core's ingest: its hits, and what it lost, which the ingest says
 *  (`view_record_lost`) even when no record in the batch is a view. A batch with neither is not
 *  handed on. What the ingest exposed. */
export async function hand_on(
	batch: ReadBatch,
	ingest: (hits: readonly EdgeHit[], o?: { lost: number }) => Promise<number>
): Promise<number> {
	if (batch.hits.length === 0 && batch.lost === 0) return 0;
	return ingest(batch.hits, batch.lost > 0 ? { lost: batch.lost } : undefined);
}

/**
 * The gap window (§17.9 step 6): the `og-rid` of each proved miss, remembered for
 * `LOG_GAP_WINDOW_MS` (bounded by `LOG_GAP_MAX_RIDS`). A `cache=origin` record marks its rid seen.
 * A rid is judged when it leaves the window: `matched` is the share of judged rids whose record
 * arrived, null until one was judged.
 */
export class LogGap {
	readonly #rids = new Map<string, { at: number; seen: boolean }>();
	#judged = 0;
	#seen = 0;

	/** Origin answered a proved miss the edge named `rid`. */
	miss(rid: string): void {
		this.#age();
		if (this.#rids.size >= LOG_GAP_MAX_RIDS) return;
		this.#rids.set(normaliseRid(rid), { at: clock.mono(), seen: false });
	}

	/** A record of a miss arrived. */
	seen(rid: string): void {
		const r = this.#rids.get(rid);
		if (r !== undefined) r.seen = true;
	}

	/** The share of judged misses whose record arrived, or null. */
	matched(): number | null {
		this.#age();
		return this.#judged === 0 ? null : this.#seen / this.#judged;
	}

	/** Below `LOG_GAP_MIN_RATIO`. */
	short(): boolean {
		const m = this.matched();
		return m !== null && m < LOG_GAP_MIN_RATIO;
	}

	#age(): void {
		const now = clock.mono();
		// @why a Map iterates in insertion order, so the oldest rid is first (test: test/views.test.ts › the share of proved misses whose record arrived is measured once each leaves its window)
		for (const [rid, r] of this.#rids) {
			if (now - r.at < LOG_GAP_WINDOW_MS) break;
			this.#rids.delete(rid);
			this.#judged++;
			if (r.seen) this.#seen++;
		}
	}
}
