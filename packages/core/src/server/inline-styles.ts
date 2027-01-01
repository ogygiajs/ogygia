import { slot as shared } from '@ogygia/machine';
import { inline_source, type CspSource } from './csp-source.ts';
import { live_event } from './live-event.ts';

const by_href = shared<Map<string, { readonly text: string; readonly source: CspSource }>>({
	name: 'ogygia.inline-style-hashes',
	version: 1,
	make: () => new Map()
});

/** A request's inlined styles: their sources, their bytes in the policy, and whether the policy
 *  already went out (`sealed`: a late sheet is linked, #2738). */
type Noted = { sources: CspSource[]; bytes: number; sealed: boolean };

const by_request = shared<WeakMap<Request, Noted>>({
	name: 'ogygia.inline-styles',
	version: 2,
	make: () => new WeakMap()
});

/** The bytes a page's policy spends on inlined region sheets' hashes at most: past it, a sheet is
 *  linked, so the policy header stays under common header size limits whatever the app's size. */
export const INLINE_STYLE_HASH_BUDGET = 4096;

function noted_of(request: Request): Noted {
	let noted = by_request.get(request);
	if (noted === undefined)
		by_request.set(request, (noted = { sources: [], bytes: 0, sealed: false }));
	return noted;
}

function style_source(href: string | null, text: string): CspSource {
	if (href === null) return inline_source(text, 'style');
	const known = by_href.get(href);
	if (known !== undefined && known.text === text) return known.source;
	const source = inline_source(text, 'style');
	by_href.set(href, { text, source });
	return source;
}

/** Notes an inline style on the request being served: its hash joins the page's policy. A region
 *  sheet passes its `href`; any other inline style passes `null`. */
export function note_inline_style(href: string | null, text: string): void {
	const request = live_event()?.request;
	if (!request) return;
	const noted = noted_of(request);
	if (noted.sealed) return;
	const source = style_source(href, text);
	if (noted.sources.some((s) => s.hash === source.hash)) return;
	noted.sources.push(source);
	noted.bytes += source.hash.length + 1;
}

/**
 * Whether a region sheet may go out inline on the request being served: only while the page's
 * policy can still carry its hash (not sealed, and within {@link INLINE_STYLE_HASH_BUDGET}); its
 * hash is noted then. False: the caller links the sheet's built file. Off any request there is no
 * policy to carry, and the sheet is inlined.
 */
export function claim_inline_style(href: string, text: string): boolean {
	const request = live_event()?.request;
	if (!request) return true;
	const noted = noted_of(request);
	if (noted.sealed) return false;
	const source = style_source(href, text);
	if (noted.sources.some((s) => s.hash === source.hash)) return true;
	if (noted.bytes + source.hash.length + 1 > INLINE_STYLE_HASH_BUDGET) return false;
	noted.sources.push(source);
	noted.bytes += source.hash.length + 1;
	return true;
}

/** From now on `request` inlines no region sheet: its policy went out, or it answers into a page
 *  whose policy went out with that page (a deferred answer, a router answer, a fragment). */
export function seal_inline_styles(request: Request): void {
	noted_of(request).sealed = true;
}

/** Whether `request` inlines no more region sheets ({@link seal_inline_styles}). */
export function inline_styles_sealed(request: Request): boolean {
	return by_request.get(request)?.sealed ?? false;
}

/** The inlined region sheets noted on `request` so far, each once. */
export function inline_styles_of(request: Request | undefined): readonly CspSource[] {
	return (request && by_request.get(request)?.sources) || [];
}

/** Adds to `sources` each inlined region sheet noted on `request` that it lacks, and seals the
 *  request: the policy these sources make is the one the page goes out with. */
export function join_inline_styles(sources: CspSource[], request: Request | undefined): void {
	if (request) seal_inline_styles(request);
	for (const source of inline_styles_of(request))
		if (!sources.some((s) => s.kind === source.kind && s.hash === source.hash))
			sources.push(source);
}
