import { html } from '@ogygia/core/plugin/utils';
import { LINE_BREAK_RE } from './tabs.ts';

const LABELS: Record<string, string> = {
	tip: 'TIP',
	info: 'INFO',
	note: 'NOTE',
	important: 'IMPORTANT',
	warning: 'WARNING',
	caution: 'CAUTION',
	danger: 'DANGER',
	details: 'Details'
};
const KIND: Record<string, string> = {
	tip: 'tip',
	info: 'info',
	note: 'info',
	important: 'important',
	warning: 'warning',
	caution: 'warning',
	danger: 'danger',
	details: 'details'
};

const OPEN = /^:::\s*([A-Za-z][\w-]*)\s*(.*)$/;
const CLOSE = /^:::\s*$/;
const FENCE = /^(\s*)(`{3,}|~{3,})/;

/** True if the source contains any `:::` container marker (cheap gate to skip the line pass). */
export function has_containers(src: string): boolean {
	return src.includes(':::');
}

/**
 * Rewrites VitePress `:::` containers to HTML admonitions: `::: tip`, `::: warning`, `::: danger`,
 * `::: info`, `::: important`, the aliases `::: note` (styled as info) and `::: caution` (styled as
 * warning), and a collapsible `::: details`, each with an optional title on the opening line:
 *
 *   ::: warning Heads up
 *   Props must be serializable.
 *   :::
 *
 * A raw-text pass before mdsvex, so a tight block (no blank lines), which CommonMark would fold into
 * one paragraph, works too: the wrapper the theme styles (`.og-admonition`) gets a blank line on each
 * side of the body, so Markdown still renders inside. The title is written into the `.svx` source as
 * Svelte markup, braces escaped (#469). A `:::` inside fenced code is left as it is. Containers nest,
 * and one the author never closed is closed at the end. Only `:::` lines change.
 */
export function transform_containers(src: string): string {
	return container_lines(src).code;
}

/** {@link transform_containers}, with the source line (from 0) each line of the code came from, or
 *  null for a source with no container. */
export function container_lines(src: string): { code: string; from: readonly number[] | null } {
	if (!has_containers(src)) return { code: src, from: null };

	const lines = src.split(LINE_BREAK_RE);
	const out: string[] = [];
	const from: number[] = [];
	const open_kinds: string[] = [];
	let fence: string | null = null;
	let at = 0;
	const push = (...written: string[]): void => {
		out.push(...written);
		for (let k = 0; k < written.length; k++) from.push(at);
	};

	for (; at < lines.length; at++) {
		const line = lines[at]!;
		const fm = FENCE.exec(line);
		if (fm) {
			const ch = fm[2][0];
			if (fence === null) fence = ch;
			else if (ch === fence) fence = null;
			push(line);
			continue;
		}
		if (fence !== null) {
			push(line);
			continue;
		}

		if (CLOSE.test(line) && open_kinds.length) {
			const kind = open_kinds.pop()!;
			push('', kind === 'details' ? '</details>' : '</div>', '');
			continue;
		}

		const om = OPEN.exec(line);
		if (om && !CLOSE.test(line)) {
			const name = om[1].toLowerCase();
			const kind = KIND[name];
			if (kind) {
				const title = om[2].trim() || LABELS[name] || name.toUpperCase();
				open_kinds.push(kind);
				if (kind === 'details') {
					push(
						'',
						`<details class="og-admonition og-admonition-details">`,
						String(html.svelte`<summary class="og-admonition-title">${title}</summary>`),
						''
					);
				} else {
					push(
						'',
						`<div class="og-admonition og-admonition-${kind}" role="note">`,
						String(html.svelte`<p class="og-admonition-title">${title}</p>`),
						''
					);
				}
				continue;
			}
		}

		push(line);
	}

	at = lines.length - 1;
	while (open_kinds.length) {
		const kind = open_kinds.pop()!;
		push('', kind === 'details' ? '</details>' : '</div>', '');
	}

	return { code: out.join('\n'), from };
}
