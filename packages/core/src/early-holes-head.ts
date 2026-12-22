/**
 * The head's early start (./early-holes.ts), as tags: written by the handle and `document()`, and
 * read by the tests that run it. Kept apart from ./early-holes.ts so the runtime, which only reads
 * the global, never loads `script()`.
 */
import { get_request_event } from '#region-server';
import { CLOCK_SKEW_SEC, group_batches } from './batches.ts';
import { early_holes } from './context.ts';
import { EARLY_HOLES_ID, EARLY_HOLES_KEY, start_early_holes, viewed_fetch } from './early-holes.ts';
import { VIEW_HEADER, VIEW_KEY } from './runtime/view-id.ts';
import { script } from './script.ts';

// views (runtime/view-id.ts): on only when a plugin asked at build time; off, this folds out
const VIEWS = typeof __OGYGIA_VIEWS__ !== 'undefined' ? __OGYGIA_VIEWS__ : false;

/** This request's noted `load` hole endpoints, taken once (the head that writes them). `request`: the
 *  one the caller holds (the handle's event); else the current render's. */
export function take_early_holes(request?: Request): string[] {
	if (!request)
		try {
			request = (get_request_event() as { request: Request }).request;
			// oxlint-disable-next-line ogygia/no-silent-failures -- no request, so no hole of it was noted
		} catch {
			return [];
		}
	const seen = early_holes.get(request);
	if (!seen) return [];
	early_holes.delete(request);
	return [...seen];
}

/** A `script()` tag's call: its code without the tag and the last `;`. */
const call_of = (tag: string): string => tag.slice('<script>'.length, -';</script>'.length);

/** The early start's script tag, the same bytes on every page (its CSP hash is computed from it).
 *  With views on, the early start runs inside a function whose `fetch` sends the view id
 *  (./early-holes.ts `viewed_fetch`). */
export const EARLY_HOLES_TAG: string = VIEWS
	? `<script>((fetch)=>${call_of(
			script(start_early_holes, EARLY_HOLES_ID, EARLY_HOLES_KEY, CLOCK_SKEW_SEC)
		)})(${call_of(script(viewed_fetch, VIEW_HEADER, VIEW_KEY))});</script>`
	: script(start_early_holes, EARLY_HOLES_ID, EARLY_HOLES_KEY, CLOCK_SKEW_SEC);

/** The head's early start for `endpoints` (the request's `load` holes): the data block, grouped by
 *  the one batch rule (./batches.ts: its batches, then the holes that go alone), then the script
 *  that sends it. Nothing for none. */
export function early_holes_head(endpoints: readonly string[]): string {
	if (endpoints.length === 0) return '';
	const { batches, alone } = group_batches(endpoints);
	return script({ json: [...batches, ...alone], id: EARLY_HOLES_ID }) + EARLY_HOLES_TAG;
}
