import { buggify, net } from '@ogygia/machine';
import { KEEP_FALLBACK_HTML } from '../keep-fallback-marker.ts';
import { warn } from '../messages/core.ts';
import {
	capability_expired,
	capability_gone,
	deny_of,
	is_allowed_region_endpoint,
	is_document_answer,
	is_redirected_answer,
	is_same_origin_response,
	RegionAnswerLater,
	RegionAnswerRefused,
	renewal_url,
	retry_after_ms
} from './region-endpoint-url.ts';
import { vouch_region_answer, type VerifiedHtml } from './html-sink.ts';
import { VIEW_HEADER, view_id } from './view-id.ts';
// views (runtime/view-id.ts): on only when a plugin asked at build time; off, this folds out
const VIEWS = typeof __OGYGIA_VIEWS__ !== 'undefined' ? __OGYGIA_VIEWS__ : false;

const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

export type HoleFetch = {
	/** Past the browser cache: the endpoint may answer `private, max-age`, and stale is the whole
	 *  point of revalidating. */
	revalidate?: boolean;
	priority?: 'high' | 'auto' | 'low';
	signal?: AbortSignal;
	/** A renewal answered this fresh capability for the hole. */
	renewed?: (fresh: string) => void;
};

const RENEWED_EARLY = 'renew-window';

/** A hole's fetch: its request started ({@link start_hole}), its answer read ({@link read_hole}).
 *  A capability this clock knows is gone asks for its renewal at once: asked as it is, the server
 *  could only refuse it. When the server refuses the renewal (`renew-window`: this clock runs ahead
 *  by more than the capability's life, or it expired too long ago to renew), the hole asks as it
 *  is, once. */
export async function fetch_hole(endpoint: string, opts: HoleFetch = {}): Promise<VerifiedHtml> {
	if (!is_allowed_region_endpoint(endpoint)) {
		if (import.meta.env.DEV) warn('region_endpoint_foreign', { endpoint });
		throw new Error('foreign region endpoint');
	}
	if (capability_gone(endpoint)) {
		const res = await renew_hole(endpoint, opts);
		if (res.status !== 403 || deny_of(res, endpoint) !== RENEWED_EARLY)
			return answer_of(endpoint, res);
		// oxlint-disable-next-line ogygia/no-silent-failures -- an answer not read: its cancel failing has nothing to stop
		void res.body?.cancel().catch(() => {});
		return answer_of(endpoint, await start_hole(endpoint, opts));
	}
	return read_hole(endpoint, start_hole(endpoint, opts), opts);
}

async function renew_hole(
	endpoint: string,
	opts: Pick<HoleFetch, 'signal' | 'renewed'>
): Promise<Response> {
	const res = await start_hole(renewal_url(endpoint), { revalidate: true, signal: opts.signal });
	const fresh = res.ok ? res.headers.get('x-ogygia-capability') : null;
	if (fresh && is_allowed_region_endpoint(fresh)) opts.renewed?.(fresh);
	return res;
}

/** The request for a hole's HTML (the page's head starts a `load` hole's the same way:
 *  ../early-holes.ts). */
export function start_hole(
	endpoint: string,
	{ revalidate = false, priority = 'auto', signal }: HoleFetch = {}
): Promise<Response> {
	if (VIEWS)
		return net.fetch(endpoint, {
			credentials: 'same-origin',
			cache: revalidate ? 'no-store' : 'default',
			priority,
			signal,
			headers: { [VIEW_HEADER]: view_id() }
		} as RequestInit);
	return net.fetch(endpoint, {
		credentials: 'same-origin',
		cache: revalidate ? 'no-store' : 'default',
		priority,
		signal
	} as RequestInit);
}

/** A hole's answer, read: whatever lands at an address is read this one way, whoever started its
 *  request. */
export async function read_hole(
	endpoint: string,
	response: Promise<Response>,
	opts: Pick<HoleFetch, 'signal' | 'renewed'> = {}
): Promise<VerifiedHtml> {
	let res = await response;
	if (res.status === 403 && capability_expired(endpoint)) res = await renew_hole(endpoint, opts);
	return answer_of(endpoint, res);
}

async function answer_of(endpoint: string, res: Response): Promise<VerifiedHtml> {
	if (is_redirected_answer(res) || !is_same_origin_response(res))
		throw new RegionAnswerRefused('redirected', res.url);
	if (res.status === 403)
		throw new RegionAnswerRefused('forbidden', res.url || endpoint, deny_of(res, endpoint));
	if (res.status === 429 || (RULES && buggify.fires('hole.answer-later')))
		throw new RegionAnswerLater(retry_after_ms(res), res.url || endpoint);
	if (!res.ok) throw new Error(`status ${res.status}`);
	const text = res.status === 204 ? KEEP_FALLBACK_HTML : await res.text();
	if (res.status !== 204 && is_document_answer(text))
		throw new RegionAnswerRefused('document', res.url);
	const html = vouch_region_answer(endpoint, res, text);
	if (html === null) throw new Error('foreign region endpoint');
	return html;
}
