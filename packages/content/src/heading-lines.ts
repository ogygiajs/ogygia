import type { Heading } from './index.ts';

/** Where each of a page's collected headings starts in its source (a 0-based line, or `null`),
 *  kept by the headings array the page's meta holds. Only a compiled markdown page has them. */
export const heading_lines: WeakMap<readonly Heading[], readonly (number | null)[]> = new WeakMap();
