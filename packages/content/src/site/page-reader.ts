import { requestEvent } from '@ogygia/core';
import { get_reader_context, type ReaderContext } from './context.ts';
import { REQUEST_CONTEXT } from './request-context-key.ts';
import type { Site } from './site.ts';

/**
 * The reader a render of the page at `slug` reads as: the one a frame around it set, else the page's
 * own (its slug, in the read context `site` derives from the request). A render with no request (a
 * client render) reads the public projection: there is no request to derive from. It reaches the
 * site through its own method, so a component that frames a page never imports the site layer.
 */
export function page_reader(site: Site | undefined, slug: string): ReaderContext {
	const set = get_reader_context();
	if (set) return set;
	const event = site ? requestEvent() : null;
	const derive = (site as { [REQUEST_CONTEXT]?: (event: unknown) => Record<string, unknown> })?.[
		REQUEST_CONTEXT
	];
	return { slug, ctx: event && derive ? derive.call(site, event) : {} };
}
