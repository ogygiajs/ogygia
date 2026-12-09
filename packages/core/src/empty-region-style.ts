import { OGYGIA_EMPTY_STYLE } from './wire-markup.ts';

const WAITING = ':not([data-hydrated],[hidden]):is([wake=visible],[when=visible])';

/**
 * The rules' text: what the tag carries and what a CSP hash covers. They box only a region with no
 * element child, still waiting on a visible wake (its own `wake`, or a deferred or live region
 * fetched when visible), not hidden, and only until it wakes (`data-hydrated`). `:not(:has(>*))`
 * also matches a region holding only comments and whitespace; `:empty` is its own rule so a browser
 * without `:has()` still applies it.
 */
export const EMPTY_REGION_CSS: string = `ogygia-region:empty${WAITING}{display:inline!important}ogygia-region:not(:has(>*))${WAITING}{display:inline!important}`;

/** The tag a head carries. */
export const EMPTY_REGION_STYLE_TAG: string = `<style ${OGYGIA_EMPTY_STYLE}>${EMPTY_REGION_CSS}</style>`;
