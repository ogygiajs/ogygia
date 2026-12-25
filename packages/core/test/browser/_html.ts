// The parsers the tests call with HTML of their own: a test's markup stands in for the page's own
// (runtime/html-sink.ts `vouch_page_html`), so it goes through the sink like an answer would.
import { region_fragment as fragment_of, take_answer } from '../../src/runtime/core.ts';
import { parse_region_html as parse, vouch_page_html } from '../../src/runtime/html-sink.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import type { Life } from '@ogygia/machine';

export const parse_region_html = (html: string): DocumentFragment => parse(vouch_page_html(html));

/** Parses `html` as an answer for a region that lives as long as `owner` (the page on screen, unless
 *  given) and takes it at once, as a region that paints it would: its page facts wait for the next
 *  hydrate. */
export const region_fragment = (
	html: string,
	owner: Life = runtime_session.visit.scope
): ReturnType<typeof fragment_of> => {
	const region = document.createElement('div');
	const answer = fragment_of(vouch_page_html(html), region, owner);
	take_answer(region, answer);
	return answer;
};
