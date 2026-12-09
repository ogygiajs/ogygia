import { slot as shared } from '@ogygia/machine';
import { inline_source, type CspSource } from './early-holes-csp.ts';
import { live_event } from './live-event.ts';

const by_href = shared<Map<string, CspSource>>({
	name: 'ogygia.inline-style-hashes',
	version: 1,
	make: () => new Map()
});

const by_request = shared<WeakMap<Request, CspSource[]>>({
	name: 'ogygia.inline-styles',
	version: 1,
	make: () => new WeakMap()
});

/** Notes an inlined region sheet on the request being served: its hash joins the page's policy.
 *  The hash is of the sheet's text, fixed per build, so it is computed once per href. */
export function note_inline_style(href: string, text: string): void {
	const request = live_event()?.request;
	if (!request) return;
	let source = by_href.get(href);
	if (source === undefined) by_href.set(href, (source = inline_source(text, 'style')));
	let noted = by_request.get(request);
	if (noted === undefined) by_request.set(request, (noted = []));
	if (!noted.includes(source)) noted.push(source);
}

/** The inlined region sheets noted on `request` so far, each once. */
export function inline_styles_of(request: Request | undefined): readonly CspSource[] {
	return (request && by_request.get(request)) || [];
}

/** Adds to `sources` each inlined region sheet noted on `request` that it lacks. */
export function join_inline_styles(sources: CspSource[], request: Request | undefined): void {
	for (const source of inline_styles_of(request))
		if (!sources.includes(source)) sources.push(source);
}
