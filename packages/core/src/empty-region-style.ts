import { OGYGIA_EMPTY_STYLE } from './wire-markup.ts';

/**
 * The rule's text: what the tag carries and what a CSP hash covers. It boxes only an empty region
 * still waiting on a visible wake (its own `wake`, or a deferred region fetched when visible), not
 * hidden, and only until it wakes (`data-hydrated`).
 */
export const EMPTY_REGION_CSS: string =
	'ogygia-region:empty:not([data-hydrated],[hidden]):is([wake=visible],[render=defer][when=visible]){display:inline!important}';

/** The tag a head carries. */
export const EMPTY_REGION_STYLE_TAG: string = `<style ${OGYGIA_EMPTY_STYLE}>${EMPTY_REGION_CSS}</style>`;
