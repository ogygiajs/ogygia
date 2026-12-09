import { slot as shared } from '@ogygia/machine';
import { inline_source, type CspSource } from './csp-source.ts';
import { live_event } from './live-event.ts';

const by_href = shared<Map<string, { readonly text: string; readonly source: CspSource }>>({
	name: 'ogygia.inline-style-hashes',
	version: 1,
	make: () => new Map()
});

const by_request = shared<WeakMap<Request, CspSource[]>>({
	name: 'ogygia.inline-styles',
	version: 1,
	make: () => new WeakMap()
});

/** The style hash of `text`: kept per sheet `href` (one entry per href, so the map stays as small
 *  as the build's sheet list), computed fresh for a style with no href. */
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
	const source = style_source(href, text);
	let noted = by_request.get(request);
	if (noted === undefined) by_request.set(request, (noted = []));
	if (!noted.some((s) => s.hash === source.hash)) noted.push(source);
}

/** The inlined region sheets noted on `request` so far, each once. */
export function inline_styles_of(request: Request | undefined): readonly CspSource[] {
	return (request && by_request.get(request)) || [];
}

/** Adds to `sources` each inlined region sheet noted on `request` that it lacks. */
export function join_inline_styles(sources: CspSource[], request: Request | undefined): void {
	for (const source of inline_styles_of(request))
		if (!sources.some((s) => s.kind === source.kind && s.hash === source.hash))
			sources.push(source);
}
