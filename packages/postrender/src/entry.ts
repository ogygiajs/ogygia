/**
 * A stored page (§3.6, §6.4): one byte sequence per leaf, with the stored marker in it, its etag
 * over the bytes and the tags, and `last-modified` at its read. A conditional request is answered
 * from the leaf.
 */
import { STORED_DOCUMENT_META } from '@ogygia/core/plugin';
import { head_end } from '@ogygia/core/internal/server';
import { sha256_b64url } from './hash.ts';
import type { Freshness, PageEntry } from './types.ts';

/** The response headers that belong to one answer, never to a stored page. */
const PER_RESPONSE: ReadonlySet<string> = new Set([
	'age',
	'connection',
	'content-length',
	'date',
	'etag',
	'keep-alive',
	'last-modified',
	'set-cookie',
	'transfer-encoding',
	'vary',
	'x-ogygia-postrender'
]);

/** The headers a stored page replays: shared ones only (no Set-Cookie, no `og-*`). */
export function shared_headers(headers: Headers): Record<string, string> {
	const out: Record<string, string> = {};
	headers.forEach((value, name) => {
		if (!PER_RESPONSE.has(name) && !name.startsWith('og-')) out[name] = value;
	});
	return out;
}

/** The bytes a leaf keeps: the render's, with the stored marker before `</head>` (a document
 *  without a head keeps its bytes as they are). */
export function stored_body(html: string): string {
	if (html.includes(STORED_DOCUMENT_META)) return html;
	const at = head_end(html);
	return at === -1 ? html : html.slice(0, at) + STORED_DOCUMENT_META + html.slice(at);
}

/** `etag = "` + base64url(sha256(body + "\0" + tags))[0..22] + `"`: tags are in it because an edge
 *  does not update tags on a 304. */
export async function etag_of(body: string, tags: readonly string[]): Promise<string> {
	return `"${(await sha256_b64url(`${body}\0${tags.join(',')}`)).slice(0, 22)}"`;
}

export interface EntryInput {
	readonly resource: string;
	readonly status: 200 | 301 | 308;
	readonly headers: Record<string, string>;
	readonly body: string;
	readonly read: number;
	readonly fresh: Required<Freshness>;
	readonly until: number;
	readonly tags: readonly string[];
}

/** A leaf's value, its etag minted over its bytes and tags. */
export async function page_entry(i: EntryInput): Promise<PageEntry> {
	return { ...i, etag: await etag_of(i.body, i.tags) };
}

/** One entity tag of an If-None-Match list (`[W/]"opaque"`), and the comma or end after it. */
const ENTITY_TAG_RE = /\s*(?:W\/)?"([^"]*)"\s*(?:,|$)/y;

/** Does an If-None-Match value match `etag`? RFC 9110 §13.1.2: `*` matches any stored page, and
 *  each listed tag is compared weakly (`W/"x"` matches `"x"`). A list that does not read as entity
 *  tags matches nothing. */
export function none_match(inm: string, etag: string): boolean {
	if (inm.trim() === '*') return true;
	const want = etag.startsWith('W/') ? etag.slice(2) : etag;
	ENTITY_TAG_RE.lastIndex = 0;
	for (;;) {
		while (inm[ENTITY_TAG_RE.lastIndex] === ',' || inm[ENTITY_TAG_RE.lastIndex] === ' ')
			ENTITY_TAG_RE.lastIndex++;
		if (ENTITY_TAG_RE.lastIndex >= inm.length) return false;
		const m = ENTITY_TAG_RE.exec(inm);
		if (!m) return false;
		if (`"${m[1]}"` === want) return true;
	}
}

/** The validators of a leaf. */
export function validators(e: PageEntry): Record<string, string> {
	return { etag: e.etag, 'last-modified': new Date(e.read).toUTCString() };
}

/** Does the request's validator match the leaf? If-None-Match wins when present (RFC 9110
 *  §13.1.3); If-Modified-Since compares with the leaf's read. */
export function not_modified(request: Request, e: PageEntry): boolean {
	const inm = request.headers.get('if-none-match');
	if (inm !== null) return none_match(inm, e.etag);
	const ims = request.headers.get('if-modified-since');
	if (ims === null) return false;
	const at = Date.parse(ims);
	return Number.isFinite(at) && at >= Math.floor(e.read / 1000) * 1000;
}

/** The answer a leaf gives `request`: a 304 when its validator matches, the headers alone for a
 *  HEAD, else the stored bytes. `body` stands in for the stored bytes (a stitched copy). */
export function entry_response(e: PageEntry, request: Request, body: string = e.body): Response {
	const headers = { ...e.headers, ...validators(e) };
	if (e.status === 301 || e.status === 308)
		return new Response(null, { status: e.status, headers });
	if (not_modified(request, e)) {
		const kept: Record<string, string> = validators(e);
		if (e.headers['cache-control']) kept['cache-control'] = e.headers['cache-control'];
		return new Response(null, { status: 304, headers: kept });
	}
	const head = request.method.toUpperCase() === 'HEAD';
	return new Response(head ? null : body, { status: e.status, headers });
}
