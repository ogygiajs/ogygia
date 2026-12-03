import {
	configure_highlight,
	fence_config_key,
	refuse_removed_options,
	render_code_region,
	type ResolvedHighlight
} from './highlight.ts';
import { default_pipeline, type CodePipeline } from './code-render.ts';
import type { MarkdownOptions } from './index.ts';
import type { SerializedRegion } from '../region-store.ts';

/** What rendering a snippet needs from a markdown config: built once per config by its owner. */
export type CodeEnv = { cfg: ResolvedHighlight; pipe: CodePipeline; config_key: string[] };

export function code_env(options: MarkdownOptions | null | undefined): CodeEnv {
	const { code, ...highlight_opts } = options ?? {};
	refuse_removed_options(code, 'markdown.code.');
	const cfg = configure_highlight(highlight_opts);
	const pipe: CodePipeline = {
		meta: code?.meta ?? default_pipeline().meta,
		variants: code?.variants ?? []
	};
	return { cfg, pipe, config_key: fence_config_key(cfg, pipe, code?.cacheSalt ?? '') };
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
	meta?: string,
	env: CodeEnv = code_env(options)
): Promise<SerializedRegion> {
	const { cfg, pipe, config_key } = env;
	return render_code_region(cfg, pipe, config_key, source, lang, meta ?? '');
}
