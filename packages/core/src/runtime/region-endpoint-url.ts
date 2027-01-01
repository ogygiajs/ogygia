import { clock } from '@ogygia/machine';
import type { HoleRefusal } from '../contract/runtime-hooks.ts';
import { entry_location } from './entry-locations.ts';
import { lru } from '@ogygia/machine';
import { batchable, CLOCK_SKEW_SEC } from '../batches.ts';

/** Hoisted (hot paths — connectedCallback/hydrate run per region); shared with core's
 *  foreign-origin checks. */
export const ABSOLUTE_URL_SCHEME: RegExp = /^[a-z][a-z0-9+.-]*:/i;

export { is_allowed_region_endpoint, is_same_origin_response } from './html-sink.ts';

function exp_of(endpoint: string, page_origin: string): number {
	try {
		const exp = Number(new URL(endpoint, page_origin).searchParams.get('exp'));
		return Number.isFinite(exp) && exp > 0 ? exp : 0;
		// oxlint-disable-next-line ogygia/no-silent-failures -- an address that does not parse has no `exp` to be past
	} catch {
		return 0;
	}
}

/**
 * Has this hole's capability (probably) EXPIRED — worth one retry with `&renew=1` after a 403? Its
 * document outlived it in a cache (server/shared-cache.ts). Read from the signed `exp` in the URL,
 * with {@link CLOCK_SKEW_SEC} of slack for a slow clock; a URL that has not expired never renews
 * (the server refuses it), so a wrong guess costs one refused request.
 */
export function capability_expired(
	endpoint: string,
	now_ms: number = clock.wall(),
	page_origin: string = location.origin
): boolean {
	const exp = exp_of(endpoint, page_origin);
	return exp > 0 && exp <= now_ms / 1000 + CLOCK_SKEW_SEC;
}

/**
 * Has this hole's capability expired by more than any clock could be off ({@link CLOCK_SKEW_SEC})?
 * Then the server refuses it for sure, and the hole asks for its renewal at once
 * (./hole-fetch.ts `fetch_hole`, #2371). One that only may have expired asks as it is first: the
 * server refuses to renew a capability that has not expired.
 */
export function capability_gone(
	endpoint: string,
	now_ms: number = clock.wall(),
	page_origin: string = location.origin
): boolean {
	const exp = exp_of(endpoint, page_origin);
	return exp > 0 && exp < now_ms / 1000 - CLOCK_SKEW_SEC;
}

/**
 * Can a page's hole ride a batch (./frame-nav.ts `join_batch`)? Only one that may ride any batch
 * (../batches.ts `batchable`), and not one whose capability expired by this browser's clock (it
 * renews on its own; the head's early start makes the same check, ../early-holes.ts).
 */
export function joins_batch(endpoint: string): boolean {
	return batchable(endpoint) && !capability_expired(endpoint);
}

/** The renewal request for an expired capability `endpoint` (the handle re-signs it, anonymous
 *  holes only, and answers the fresh capability in `x-ogygia-capability`). */
export function renewal_url(endpoint: string): string {
	return `${endpoint + (endpoint.includes('?') ? '&' : '?')}renew=1`;
}

const DOCUMENT_START_RE = /^\s*(?:<!doctype\b|<html\b)/i;

/** Is this hole answer a whole document rather than the region's fragment? Something in front of
 *  ogygia's handle answered (an auth wall, a locale bounce, a 404 handler). */
export function is_document_answer(text: string): boolean {
	return DOCUMENT_START_RE.test(text.slice(0, 256));
}

/** A region request that was redirected (to this origin or another) did not reach the endpoint it
 *  named: whatever answered is not the region. */
export function is_redirected_answer(res: Response): boolean {
	return res.redirected === true;
}

/**
 * Why a hole's answer was refused:
 * - `redirected` / `document`: something in front of ogygia's handle answered instead;
 * - `forbidden`: the handle refused the capability (a 403, `deny` says why — `foreign-key` when the
 *   page and the islands endpoint came from different deployments).
 */
export type RegionRefusal = HoleRefusal;

/** The error a refused answer throws: the fetch loop does not retry it (the answer is
 *  deterministic — a redirect rule, a refused capability, not a flaky network) and DEV names the
 *  culprit. */
export class RegionAnswerRefused extends Error {
	override name = 'RegionAnswerRefused';
	readonly reason: RegionRefusal;
	readonly final_url: string;
	/** `forbidden`: the server's `x-ogygia-deny`, with its key fingerprint and the capability's */
	readonly deny?: string;

	constructor(reason: RegionRefusal, final_url: string, deny?: string) {
		super(`region answer refused: ${reason}${deny ? ` (${deny})` : ''} (${final_url})`);
		this.reason = reason;
		this.final_url = final_url;
		this.deny = deny;
	}
}

/** The error a hole whose endpoint is on another origin ends with: never asked, never asked again
 *  (the page wrote an endpoint the runtime will not fetch), so it fails for good. */
export class RegionEndpointForeign extends Error {
	override name = 'RegionEndpointForeign';

	constructor(endpoint: string) {
		super(`foreign region endpoint (${endpoint})`);
	}
}

/** The error a 429 throws: the endpoint's budget for this visitor is spent. `wait_ms`: how long its
 *  `Retry-After` says to wait, or null when it sent none (a proxy's 429, a server without one). */
export class RegionAnswerLater extends Error {
	override name = 'RegionAnswerLater';
	readonly wait_ms: number | null;

	constructor(wait_ms: number | null, url: string) {
		super(`region answer: 429 Too Many Requests (${url})`);
		this.wait_ms = wait_ms;
	}
}

/** A response's `Retry-After` in ms: delta-seconds, or an HTTP date; null when absent or unreadable. */
export function retry_after_ms(res: Response): number | null {
	const v = res.headers.get('retry-after')?.trim();
	if (!v) return null;
	if (/^\d+$/.test(v)) return Number(v) * 1000;
	const at = Date.parse(v);
	return Number.isNaN(at) ? null : Math.max(0, at - clock.wall());
}

/** The reason a 403 without `x-ogygia-deny` gets: ogygia's handle never answered it. */
export const NOT_OGYGIA_403 =
	'not ogygia: a proxy, CDN or firewall in front answered (a 403 without x-ogygia-deny)';

/** The `x-ogygia-deny` reasons that are about the answering server, not the request: a server of
 *  another build or key gives them to a capability its own build would take (#1752). */
export const OTHER_BUILD_DENIALS: ReadonlySet<string> = new Set(['sig', 'shape', 'foreign-key']);

/**
 * A 403 from the islands endpoint, as one line: its `x-ogygia-deny` reason, and for `foreign-key`
 * the two keys (the capability's `&k=`, the answering server's `x-ogygia-key`). A 403 with no reason
 * came from something in front of the handle (a bot wall), or from a server before reasons.
 */
export function deny_of(res: Response, endpoint: string): string {
	const why = res.headers.get('x-ogygia-deny');
	if (why === null) return NOT_OGYGIA_403;
	if (why !== 'foreign-key') return why;
	let minted = '';
	try {
		minted = new URL(endpoint, location.href).searchParams.get('k') ?? '';
		// oxlint-disable-next-line ogygia/no-silent-failures -- the endpoint parsed to be fetched; the diagnosis goes without its key otherwise
	} catch {}
	return `foreign-key: signed by ${minted || '?'}, answered by ${res.headers.get('x-ogygia-key') ?? '?'}`;
}

/**
 * Normalize a hydrate `entry` for `import()`.
 *
 * Root-absolute paths (`/@id/…`, `/_app/…`) and absolute URLs import as-is. Relative specs
 * (`./_app/…`, `../_app/…`) must resolve against the **document** URL — `import()` would
 * otherwise resolve them against the runtime module (`/_app/immutable/og-runtime.*`)
 * and produce `/_app/_app/…` 404s on nested routes.
 */
export function island_module_url(entry: string, base?: string): string {
	if (!entry) return entry;
	const located = entry_location(entry, base);
	if (located) return located;
	if (entry.startsWith('/') || ABSOLUTE_URL_SCHEME.test(entry)) return entry;
	const b = base ?? location.href;
	const key = `${b}\n${entry}`;
	const hit = module_urls.get(key);
	if (hit !== undefined) return hit;
	const resolved = new URL(entry, b);
	const out = resolved.pathname + resolved.search + resolved.hash;
	module_urls.set(key, out);
	return out;
}
const module_urls = lru<string, string>({ name: 'island module urls', max: 4000 });
