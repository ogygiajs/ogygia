/**
 * A page made for ONE browser — its devtools events (hooks.ts), the profiler's beacon (profiler/), the
 * switch's Set-Cookie — must never reach a shared cache, whatever `cache-control` the app set: a CDN that
 * keeps HTML would hand that browser's page to every visitor. A response whose headers cannot be
 * changed (a fetched or redirect Response handed back as it is) is left as it is, and said.
 */
import { noted } from '@ogygia/machine';
import { warn } from '../messages/server.ts';
import type { RequestFacts } from '../plugin/facts.ts';

const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

export function mark_personal(response: Response): void {
	uncached(response, 'private, no-store', 'personal_response_unmarked', 'Cookie');
}

function uncached(
	response: Response,
	cache_control: string,
	code: 'personal_response_unmarked' | 'cut_response_unmarked',
	vary?: string
): void {
	try {
		response.headers.set('cache-control', cache_control);
		if (vary !== undefined) response.headers.append('vary', vary);
	} catch (error) {
		warn(code, { status: response.status }, error);
	}
}

/**
 * A render cut short (`RequestFacts.cut`, `HtmlPass.cut`: a cancelled request, an element the app's
 * pass could not render) goes to its visitor and into no cache, whatever `cache-control` the app
 * set: a page or a hole answer it cut gets `no-store` (`private, no-store` when it was private).
 * Nothing when `cut` is null.
 */
export function mark_cut(response: Response, cut: string | null): Response {
	if (cut === null) return response;
	const was = response.headers.get('cache-control') ?? '';
	uncached(
		response,
		/(^|,)\s*private\s*(,|$)/i.test(was) ? 'private, no-store' : 'no-store',
		'cut_response_unmarked'
	);
	return response;
}

/** A streamed answer's own facts (`facts.streamed`), for a stream core does not make itself (the
 *  server router's): `note_stream(request)` as its headers leave, `note_stream(request,
 *  'stream_card')` when an error card goes out in it. A visitor who leaves cuts it as
 *  `stream_left` (plugin/request-scope.ts). So `facts.cut === null` means the stream closed
 *  whole. */
export function note_stream(facts: RequestFacts, cut?: 'stream_card'): void {
	facts.streamed = true;
	if (cut !== undefined) cut_render(facts, cut);
}

/** Records what `pass` left undone in `facts.cut`, the first named, and says it to a simulated
 *  platform (`noted`, rules builds only) as it is first set; returns `facts.cut`. */
export function cut_render(facts: RequestFacts, cut: string | null): string | null {
	if (cut === null || facts.cut !== null) return facts.cut;
	facts.cut = cut;
	if (RULES) noted.say('render.cut', cut);
	return cut;
}
