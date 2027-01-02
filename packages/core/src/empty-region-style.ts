import { OG_BLANK, OG_FAILED, OGYGIA_EMPTY_STYLE } from './wire-markup.ts';

/**
 * The rule's text: what the tag carries and what a CSP hash covers. It boxes only a region that
 * draws nothing, still waiting on a visible wake (its own `wake`, or a deferred or live region
 * fetched when visible), not hidden, and only until it wakes (`data-hydrated`) or its wait fails
 * (`data-og-failed`). "Draws nothing" is the viewport watch's mark (`data-og-blank`,
 * ./runtime/blank.ts), set once the runtime watches it; before that, `:empty` is the same test for
 * a region with no child at all, so such a region has its box from first paint.
 */
export const EMPTY_REGION_CSS: string = `ogygia-region:is(:empty,[${OG_BLANK}]):not([data-hydrated],[data-nested],[hidden],[${OG_FAILED}]):is([wake=visible],[when=visible]){display:inline!important}`;

/** The tag a head carries. */
export const EMPTY_REGION_STYLE_TAG: string = `<style ${OGYGIA_EMPTY_STYLE}>${EMPTY_REGION_CSS}</style>`;
