/**
 * THE EMPTY-REGION STYLE. A region is `display: contents`, so one with nothing in it (a client-only
 * region before it wakes) has no box, and a `visible` wake never sees it. While it is `:empty` this
 * rule gives it an inline box, so the viewport watch sees it like any other; once content lands
 * `:empty` stops matching and its own `display: contents` applies again. Every head that can hold a
 * region carries it: the handle's head chunk, `document()`, and a federation fragment's CSS.
 * Universal (no node:crypto: its CSP hash is ./server/early-holes-csp.ts `EMPTY_REGION_SOURCE`).
 */
import { OGYGIA_EMPTY_STYLE } from './wire-markup.ts';

/** The rule's text: what the tag carries and what a CSP hash covers. */
export const EMPTY_REGION_CSS: string = 'ogygia-region:empty{display:inline!important}';

/** The tag a head carries. */
export const EMPTY_REGION_STYLE_TAG: string = `<style ${OGYGIA_EMPTY_STYLE}>${EMPTY_REGION_CSS}</style>`;
