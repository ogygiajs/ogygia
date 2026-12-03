import type { MetaParser } from './code.ts';
import { mark_fence } from './marks.ts';

export type InlineMarkerOptions = {
	/** Class(es) for the wrapping `<span>`s. Defaults style via `theme.css` (`og-mark-*`); pass your
	 *  own to match an existing skin (svelte.dev uses `highlight add` / `highlight remove`). */
	classes?: { add?: string; remove?: string };
};

/**
 * `+++added+++` / `---removed---` INLINE diff markers — svelte.dev's fence dialect for marking a
 * changed SPAN inside a line (the line-level cousin is `diff_markers`). The delimiters are taken out
 * where the fence is highlighted, and what each pair held is wrapped in a `<span>` of its class.
 *
 * A fence-meta parser for the fence pipeline's `code.meta` slot. A `---` ALONE on a line is never a
 * marker (frontmatter shown in a fence / an `<hr>`); markers pair with the next same-type marker; an
 * unpaired marker is left as-is. Markdown-family fences, and `diff`, render the markers as written.
 */
export function inline_markers(options: InlineMarkerOptions = {}): MetaParser {
	const inline = {
		add: options.classes?.add ?? 'og-mark og-mark-add',
		remove: options.classes?.remove ?? 'og-mark og-mark-remove'
	};
	return (fence) => mark_fence(fence, { inline });
}
