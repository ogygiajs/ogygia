/**
 * What keeps a render from being kept (§5.2): one closed set of codes. `refused_before_body` reads
 * the headers and the facts, so a refused answer's body is never read; `refused_after_body` reads
 * the bytes.
 */
import type { RefusalCode } from './messages.ts';

/** What the checks before the body read. */
export interface BeforeBody {
	readonly status: number;
	readonly headers: Headers;
	/** The form the request asked for, which names the content type it keeps. */
	readonly form: 'document' | 'data' | 'answer' | 'remote' | 'hole';
	/** The app's own `cache-control`, as core recorded it before any plugin ran. */
	readonly app: string | null | undefined;
	readonly per_visitor: string | null;
	readonly cut: string | null;
	readonly streamed: boolean;
}

const PERMANENT: ReadonlySet<number> = new Set([301, 308]);
const CSP_HEADERS: readonly string[] = [
	'content-security-policy',
	'content-security-policy-report-only'
];
/** A nonce in a policy: one visitor's nonce would be every visitor's. */
const CSP_NONCE = "'nonce-";
/** What each form keeps (a remote answer and a data answer are JSON). */
const FORM_TYPE: Readonly<Record<BeforeBody['form'], string>> = {
	document: 'text/html',
	answer: 'text/html',
	data: 'application/json',
	remote: 'application/json',
	hole: 'text/html'
};

/** A permanent redirect with a location: kept as its status and location. */
export const permanent_redirect = (status: number, headers: Headers): boolean =>
	PERMANENT.has(status) && headers.has('location');

/** The first refusal the headers and facts give, with the vary that decided it, or null. */
export function refused_before_body(b: BeforeBody): { code: RefusalCode; vary?: string } | null {
	if (b.per_visitor !== null) return { code: 'per_visitor_vary', vary: b.per_visitor };
	if (b.cut !== null) return { code: 'cut' };
	if (b.app != null && /(^|,)\s*(private|no-store)\s*(,|=|$)/i.test(b.app))
		return { code: 'app_cache_control' };
	if (b.headers.has('set-cookie')) return { code: 'set_cookie' };
	if (b.status !== 200 && !permanent_redirect(b.status, b.headers)) return { code: 'status' };
	if (b.status === 200 && !(b.headers.get('content-type') ?? '').includes(FORM_TYPE[b.form]))
		return { code: 'not_html' };
	if (b.streamed) return { code: 'streamed' };
	if (CSP_HEADERS.some((h) => b.headers.get(h)?.includes(CSP_NONCE))) return { code: 'csp_nonce' };
	return null;
}

/** Kit's own boot of streamed load promises: a body that declares it baked one settle's resolve
 *  scripts in, and is never kept. */
const KIT_DEFERRED_BOOT_RE = /const deferred = new Map\(\);/;

/** Kit answers a failed `query` with status 200 and a body of `{ type: 'error', … }`. */
function remote_failed(body: string): boolean {
	try {
		const v: unknown = JSON.parse(body);
		return typeof v === 'object' && v !== null && (v as { type?: unknown }).type === 'error';
		// oxlint-disable-next-line ogygia/no-silent-failures -- not JSON, so not Kit's answer to a query: refused like a failed one, with that refusal's reason
	} catch {
		return true;
	}
}

/** The first refusal the bytes give, or null. */
export function refused_after_body(
	body: string,
	form: BeforeBody['form'],
	max_bytes: number
): RefusalCode | null {
	if (new TextEncoder().encode(body).byteLength > max_bytes) return 'too_large';
	if (form === 'remote' && remote_failed(body)) return 'remote_error';
	if ((form === 'document' || form === 'answer') && KIT_DEFERRED_BOOT_RE.test(body))
		return 'stream_kit_unreplayable';
	return null;
}
