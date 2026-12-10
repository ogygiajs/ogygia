import {
	configure_highlight,
	fence_config_key,
	render_code,
	type CodePlace,
	type ResolvedHighlight
} from './highlight.ts';
import { CODE_KEYS, MARKDOWN_KEYS, refuse_options } from './options.ts';
import { default_pipeline, type CodePipeline } from './code.ts';
import type { MarkdownOptions } from './index.ts';
import type { SerializedRegion } from '../region-store.ts';

/** What rendering a snippet needs from a markdown config: built once per config by its owner. */
export type CodeEnv = { cfg: ResolvedHighlight; pipe: CodePipeline; config_key: string[] };

/** A markdown config, its keys checked, as the highlighter config and fence pipeline every entry
 *  point (a markdown page, a snippet) renders code with. */
export function markdown_env(options: MarkdownOptions | null | undefined): {
	cfg: ResolvedHighlight;
	pipe: CodePipeline;
} {
	const { code, wrapperClass, highlight } = options ?? {};
	refuse_options(options, 'markdown.', MARKDOWN_KEYS);
	refuse_options(code, 'markdown.code.', CODE_KEYS);
	const cfg = configure_highlight({ wrapperClass, highlight });
	const pipe: CodePipeline = {
		meta: code?.meta ?? default_pipeline().meta,
		variants: code?.variants ?? []
	};
	return { cfg, pipe };
}

export function code_env(options: MarkdownOptions | null | undefined): CodeEnv {
	const { cfg, pipe } = markdown_env(options);
	return { cfg, pipe, config_key: fence_config_key(cfg, pipe, options?.code?.cacheSalt ?? '') };
}

/**
 * The engine behind `import.meta.og.code(source, lang, meta?)`: renders a `lang` snippet (with an
 * optional `meta` infostring) to a {@link SerializedRegion} through the same fence path a markdown
 * code block takes (the app's highlighter config, meta parsers, variant generators, the fence
 * cache). The html matches the same fence in a document, except that a document fence also carries
 * a code id.
 */
export async function render_snippet(
	options: MarkdownOptions | null | undefined,
	source: string,
	lang: string,
	meta: string,
	place: CodePlace,
	env: CodeEnv = code_env(options)
): Promise<SerializedRegion> {
	const { cfg, pipe, config_key } = env;
	return { html: await render_code(cfg, pipe, config_key, source, lang, meta, place) };
}
