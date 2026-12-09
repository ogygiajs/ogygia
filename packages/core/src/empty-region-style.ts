import { OGYGIA_EMPTY_STYLE } from './wire-markup.ts';

/**
 * The rules' text: what the tag carries and what a CSP hash covers. They box only a region with no
 * element child (`:empty`, or `:not(:has(*))` for one holding only comments and whitespace, a second
 * rule so a browser without `:has()` still applies the first), still waiting on a visible wake (its
 * own `wake`, or a deferred or live region fetched when visible), not hidden, and only until it wakes
 * (`data-hydrated`).
 */
export const EMPTY_REGION_CSS: string =
	'ogygia-region:empty:not([data-hydrated],[hidden]):is([wake=visible],[when=visible]){display:inline!important}' +
	'ogygia-region:not([data-hydrated],[hidden],:has(*)):is([wake=visible],[when=visible]){display:inline!important}';

/** The tag a head carries. */
export const EMPTY_REGION_STYLE_TAG: string = `<style ${OGYGIA_EMPTY_STYLE}>${EMPTY_REGION_CSS}</style>`;
