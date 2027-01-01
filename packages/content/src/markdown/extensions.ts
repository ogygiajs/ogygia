/**
 * Markdown extensions: what another Vite plugin adds to content's markdown pipeline without either
 * package importing the other. A plugin offers one on its Vite plugin object as
 * `api.ogygiaMarkdown`; `content()` reads the resolved plugin list and holds each offer in the
 * bridge, owned by that config, so a config that stops listing the plugin (or offers nothing) drops
 * it, and the preprocessor reads the live set on every compile.
 *
 * @packageDocumentation
 */
import type {
	MARKDOWN_EXTENSION_API,
	MarkdownExtension as Offered,
	MarkdownFinish,
	WrittenLines
} from '@ogygia/compiler/vite';
import { scope } from '@ogygia/machine';
import { bridge } from '../bridge.ts';
import { OgygiaError } from '../messages/build.ts';
import type { ParsePlugin } from 'mdsvex/compile';

export type { MarkdownFinish, WrittenLines };

/** A markdown extension another plugin offers (compiler's contract, with mdsvex parse plugins). */
export type MarkdownExtension = Offered<ParsePlugin>;

/** The Vite plugin `api` key an extension is offered under. */
export const EXTENSION_API: typeof MARKDOWN_EXTENSION_API = 'ogygiaMarkdown';

function is_extension(value: unknown): value is MarkdownExtension {
	if (value === null || typeof value !== 'object') return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.name === 'string' &&
		typeof v.cache_key === 'function' &&
		(v.parse === undefined || Array.isArray(v.parse)) &&
		(v.finish === undefined || typeof v.finish === 'function') &&
		(v.written === undefined || typeof v.written === 'function')
	);
}

/** Hold the extensions `plugins` offer, under a new lifetime that ends the previous config's. */
export function hold_markdown_extensions(
	plugins: readonly { name?: string; api?: unknown }[]
): void {
	bridge.markdownExtensionsScope?.close();
	const life = (bridge.markdownExtensionsScope = scope());
	for (const p of plugins) {
		const offer = (p.api as Record<string, unknown> | undefined)?.[EXTENSION_API];
		if (offer === undefined) continue;
		if (!is_extension(offer))
			throw new OgygiaError('content_markdown_extension_invalid', { plugin: p.name ?? '?' });
		bridge.markdownExtensions.set(offer.name, offer, life);
	}
}

/** The extensions held now, in the order they were set. */
export function markdown_extensions(): MarkdownExtension[] {
	return [...bridge.markdownExtensions.values()];
}

/** Where the lines of the page `filename` (without a query) holding `source` were written, by the
 *  extension that rewrote it, or null. Two extensions that both answer fail the build. */
export function written_lines(
	extensions: readonly MarkdownExtension[],
	source: string,
	filename: string
): WrittenLines | null {
	let found: { name: string; lines: WrittenLines } | null = null;
	for (const e of extensions) {
		const lines = e.written?.(source, filename);
		if (!lines) continue;
		if (found)
			throw new OgygiaError('content_markdown_written_twice', {
				file: filename,
				first: found.name,
				second: e.name
			});
		found = { name: e.name, lines };
	}
	return found?.lines ?? null;
}
