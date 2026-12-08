/**
 * A page made for ONE browser — its devtools events (hooks.ts), the profiler's beacon (profiler/), the
 * switch's Set-Cookie — must never reach a shared cache, whatever `cache-control` the app set: a CDN that
 * keeps HTML would hand that browser's page to every visitor. A response whose headers cannot be
 * changed (a fetched or redirect Response handed back as it is) is left as it is, and said.
 */
import { noted } from '@ogygia/machine';
import { warn } from '../messages/server.ts';

const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

export function mark_personal(response: Response): void {
	uncached(response, 'private, no-store', 'Cookie');
}

function uncached(response: Response, cache_control: string, vary?: string): void {
	try {
		response.headers.set('cache-control', cache_control);
		if (vary !== undefined) response.headers.append('vary', vary);
	} catch (error) {
		warn('personal_response_unmarked', { status: response.status }, error);
	}
}

/**
 * A render cut short (`RequestFacts.cut`, `HtmlPass.cut`: a cancelled request, an element the app's
 * pass could not render) goes to its visitor and into no cache, whatever `cache-control` the app
 * set: a page or a hole answer it cut gets `no-store`. Nothing when `cut` is null.
 */
export function mark_cut(response: Response, cut: string | null): Response {
	if (cut === null) return response;
	note_cut(cut);
	uncached(response, 'no-store');
	return response;
}

/** A render cut short, said to a simulated platform (`noted`), whose oracles read it. Rules builds
 *  only; nothing when `cut` is null. */
export function note_cut(cut: string | null): void {
	if (RULES && cut !== null) noted.say('render.cut', cut);
}
