import { OGYGIA_EMPTY_STYLE } from './wire-markup.ts';

/** The rule's text: what the tag carries and what a CSP hash covers. */
export const EMPTY_REGION_CSS: string = 'ogygia-region:empty{display:inline!important}';

/** The tag a head carries. */
export const EMPTY_REGION_STYLE_TAG: string = `<style ${OGYGIA_EMPTY_STYLE}>${EMPTY_REGION_CSS}</style>`;
