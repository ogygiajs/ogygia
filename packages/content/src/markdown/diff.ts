import type { MetaParser } from './code.ts';
import { mark_fence } from './marks.ts';

/**
 * `+++` / `---` DIFF MARKERS — svelte.dev's fence dialect for "change this code" prose.
 *
 * A line starting `+++ ` reads as ADDED, `--- ` as REMOVED; the marker is taken out before the code
 * is highlighted, and the line is classed for the theme (`og-diff og-diff-add` /
 * `og-diff og-diff-remove`):
 *
 *   ```js
 *   --- export let count;
 *   +++ let { count } = $props();
 *   ```
 *
 * A fence-meta parser for the fence pipeline's `code.meta` slot. Inert on fences that carry no
 * marker. Languages where a leading `---` is REAL syntax (yaml's document separator, markdown's
 * rule, the diff language itself) are skipped entirely: mark those with `// [!code ++]` comments.
 */
export function diff_markers(): MetaParser {
	return (fence) => mark_fence(fence, { diff: true });
}
