import type { Component } from 'svelte';
import { getContext, setContext } from 'svelte';
import type { Site } from './site.ts';

const KEY = Symbol.for('ogygia.content.shell');

/** Element-override map: markdown tag name → the component that renders it (via `SiteSlot`). */
export type ComponentMap = Record<string, Component<Record<string, unknown>>>;

export type ShellContext = {
	/** Optional: absent on the leak-free path (corpus server-only, nav fed as data). Bricks that need
	 *  it (a `SiteSlot` component override) fall back to `components` / plain behavior. */
	site?: Site;
	base: string;
	components?: ComponentMap;
	/** The shell's brand/site name — bricks use it to suffix the document `<title>`. */
	title?: string;
};

export function set_shell_context(ctx: ShellContext): void {
	setContext(KEY, ctx);
}

const READER_KEY = Symbol.for('ogygia.content.reader');

/** The page a render reads for: its full slug. */
export type ReaderContext = { slug: string };

export function set_reader_context(ctx: ReaderContext): void {
	setContext(READER_KEY, ctx);
}

export function get_reader_context(): ReaderContext | undefined {
	return getContext<ReaderContext | undefined>(READER_KEY);
}

/** The context entries a render of one page's body needs, for a render started outside the
 *  shell. */
export function body_context(shell: ShellContext, reader: ReaderContext): Map<symbol, unknown> {
	return new Map<symbol, unknown>([
		[KEY, shell],
		[READER_KEY, reader]
	]);
}

/** A page's document title: its own, then the shell's site name when there is one. */
export function document_title(title: string, shell: ShellContext | undefined): string {
	return shell?.title ? `${title} — ${shell.title}` : title;
}

/** The shell's context, for a brick inside `<Shell>`: the site without passing it down as props.
 *  The shell sets it once; a brick given explicit props (used outside a shell) needs none. */
export function get_shell_context(): ShellContext | undefined {
	return getContext<ShellContext | undefined>(KEY);
}
