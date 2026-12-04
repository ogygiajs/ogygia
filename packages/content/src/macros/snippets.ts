/**
 * `import.meta.og.code(…)` and `.md(…)` as plugin macros: each call baked through the app's markdown
 * config (highlighted fences, parse plugins) and inlined as a static region. The `content()` plugin
 * registers these in a build.
 */
import type { MarkdownOptions } from '../markdown/index.ts';
import { code_env, render_snippet, type CodeEnv } from '../markdown/snippet.ts';
import { render_markdown } from '../markdown/render-md.ts';
import type { JsRegion } from '@ogygia/compiler';
import { rewrite_code } from './code.ts';

/** A macro the way ogygia's build (`b.macro`) takes it. */
export interface SnippetMacro {
	name: 'code' | 'md';
	handler: (
		code: string,
		m: {
			id: string;
			markupExts: readonly string[];
			regions: (code: string) => readonly JsRegion[] | null;
		}
	) => Promise<string>;
}

/**
 * @internal The `code` / `md` macro pair for a markdown config (`null` = the defaults). Both markers
 * share one rewrite, so whichever runs first bakes both.
 */
export function snippet_macros(config: () => MarkdownOptions | null | undefined): SnippetMacro[] {
	let env: { for: MarkdownOptions | null | undefined; value: CodeEnv } | null = null;
	const env_for = (cfg: MarkdownOptions | null | undefined): CodeEnv => {
		if (env === null || env.for !== cfg) env = { for: cfg, value: code_env(cfg) };
		return env.value;
	};
	const handler: SnippetMacro['handler'] = (code, m) => {
		const cfg = config();
		return rewrite_code(
			code,
			m.id,
			m.markupExts,
			async (call) => {
				if (call.kind === 'md') return render_markdown(cfg, call.source);
				const place = { file: m.id, line: call.line, column: call.column };
				return (await render_snippet(cfg, call.source, call.lang, call.meta, place, env_for(cfg)))
					.html;
			},
			(src) => {
				const r = m.regions(src);
				return r ? [...r] : null;
			}
		);
	};
	return [
		{ name: 'code', handler },
		{ name: 'md', handler }
	];
}
