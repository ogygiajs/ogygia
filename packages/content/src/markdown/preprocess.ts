import fs from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import type { PreprocessorGroup } from 'svelte/compiler';
import {
	CompilerSession,
	compile_inputs,
	parsed_text,
	type CompileResult,
	type MathRenderer,
	type SmartPunctuationOptions
} from 'mdsvex/compile';
import type { MathOptions } from 'mdsvex/math';
import { BuildCache, content_css_key } from '@ogygia/compiler';
import { scope } from '@ogygia/machine';
import { bridge } from '../bridge.ts';
import { RegionStore } from '../region-store.ts';
import { container_lines } from './containers.ts';
import { mapped_line, transform_tabs } from './tabs.ts';
import { is_mapping, parse_yaml } from './frontmatter.ts';
import { error_at_or_start } from './error-at.ts';
import { module_script, try_region_emit } from './region-emit.ts';
import { app_identity, cache_identity } from './cache-identity.ts';
import { markdown_extensions, written_lines, type MarkdownExtension } from './extensions.ts';
import {
	DEFAULT_OVERRIDE_TAGS,
	document_plugin,
	SLOT_TAG,
	type TemplateReader
} from './document.ts';
import { fold_sections, type PageSection } from './sections.ts';
import {
	fence_config_key,
	fence_highlighter,
	get_highlighter,
	slotted_pre,
	svelte_blocks
} from './highlight.ts';
import { markdown_env } from './snippet.ts';
import { OgygiaError, warn } from '../messages/build.ts';
import { dedent } from '@ogygia/core/plugin/utils';
import type { MarkdownOptions } from './index.ts';

/** Default file extensions handled by {@link markdown}. */
export const extensions = ['.svx', '.md'] as const;

const BACKSLASH_G = /\\/g;
const TAB_IMPORT_RE = /^\s*import\b[^\n]*\bTab(?:Group)?\b[^\n]*\bfrom\b/m;
const LT_SCRIPT_G = /<(?=\/?(?:script|style))/gi;
const LT_G = /</g;
const CR_G = /\r\n?/g;
const SMART_PUNCTUATION: Readonly<SmartPunctuationOptions> = {
	quotes: true,
	ellipses: true,
	dashes: false
};

async function load_math(options: MathOptions): Promise<MathRenderer> {
	const m = await import('mdsvex/math');
	return m.load_math(options);
}

function transform_islands(content: string, filename: string): string | null {
	return bridge.transform ? bridge.transform(content, filename) : null;
}

function stamps_of(files: readonly string[]): number[] {
	return files.map((f) => {
		try {
			return fs.statSync(f).mtimeMs;
			// oxlint-disable-next-line ogygia/no-silent-failures -- a file that is gone has no time, and a kept compile that read it compiles again
		} catch {
			return -1;
		}
	});
}

function unchanged(files: readonly string[] | undefined, stamps: readonly number[] | undefined) {
	if (!files?.length) return true;
	const now = stamps_of(files);
	return now.every((t, i) => t !== -1 && t === stamps?.[i]);
}

function source_line(filename: string): string | null {
	const base = filename.replace(BACKSLASH_G, '/').split('/').pop() ?? '';
	if (!base) return null;
	return `export const __ogygia_source = () => import(${JSON.stringify(`./${base}?raw`)}).then((m) => m.default);`;
}

function inject_module(code: string, lines: string[]): string {
	if (!lines.length) return code;
	const block = lines.join('\n');
	const open = module_script(code);
	if (open) return `${code.slice(0, open.text)}\n${block}${code.slice(open.text)}`;
	return dedent`
		<script module>
		${block}
		</script>
		${code}
	`;
}

function script_json(value: unknown, all_lt: boolean): string {
	const json = JSON.stringify(value);
	return all_lt ? json.replace(LT_G, '\\u003c') : json.replace(LT_SCRIPT_G, '\\u003c');
}

const section_files = new BuildCache<PageSection[]>('sections');

function sections_line(page: string, doc_key: string, sections: PageSection[]): string {
	const file = section_files.set(doc_key, sections);
	if (file === null)
		return `export const __ogygia_sections = () => Promise.resolve(${script_json(sections, true)});`;
	let spec = file;
	if (isAbsolute(page)) {
		spec = relative(dirname(page), file).replace(BACKSLASH_G, '/');
		if (!spec.startsWith('.')) spec = `./${spec}`;
	}
	return `export const __ogygia_sections = () => import(${JSON.stringify(spec)}).then((m) => m.default);`;
}

function with_metadata(
	code: string,
	frontmatter: Record<string, unknown> | undefined,
	metadata: Record<string, unknown>,
	written: Readonly<Record<string, string>>
): string {
	const fields = Object.entries(metadata).map(
		([k, v]) =>
			`${script_json(k, true)}:${Object.hasOwn(written, k) ? written[k] : script_json(v, true)}`
	);
	const line = `export const metadata = {${fields.join(',')}};`;
	if (frontmatter === undefined) return inject_module(code, [line]);
	const theirs = `export const metadata = ${script_json(frontmatter, false)};`;
	const at = code.indexOf(theirs);
	if (at === -1) throw new OgygiaError('content_markdown_metadata_unread');
	return `${code.slice(0, at)}${line}${code.slice(at + theirs.length)}`;
}

function register_island_scanner(
	run_markup: (content: string, filename: string) => Promise<unknown>,
	exts: readonly string[]
): void {
	bridge.scan = async ({
		root,
		readFile
	}: {
		root: string;
		readFile: (abs: string) => string | null;
	}) => {
		const files: string[] = [];
		const walk = (dir: string) => {
			let entries;
			try {
				entries = fs.readdirSync(dir, { withFileTypes: true });
				// oxlint-disable-next-line ogygia/no-silent-failures -- a folder that cannot be read holds no pages to watch
			} catch {
				return;
			}
			for (const e of entries) {
				if (e.isDirectory()) {
					if (e.name === 'node_modules' || e.name === '.svelte-kit' || e.name === '.git') continue;
					walk(join(dir, e.name));
				} else if (exts.some((x) => e.name.endsWith(x))) {
					files.push(join(dir, e.name));
				}
			}
		};
		walk(join(root, 'src'));
		bridge.contentScan?.close();
		const this_scan = (bridge.contentScan = scope());
		for (const file of files) {
			const raw = readFile(file);
			if (raw == null) continue;
			const res = await run_markup(raw, file);
			if (res && typeof (res as { code?: unknown }).code === 'string')
				bridge.contentModules.add([file, (res as { code: string }).code], this_scan);
		}
	};
}

type Kept = { code: string; deps?: string[]; stamps?: number[] };

/** The preprocessor `ogygiaPreprocess` returns, for `given` options. `read_as` is who reads
 *  every page's template, when the caller knows it (`md()` reads its snippet as data); null decides
 *  per page: a `.md` page of a region app is read as data, any other page by Svelte. */
export function markdown_group(
	given: MarkdownOptions,
	read_as: TemplateReader | null
): PreprocessorGroup {
	const { cfg, pipe: pipeline } = markdown_env(given);
	const {
		headingIds = true,
		headings = true,
		overrides = false,
		containers = true,
		tabs = true,
		headingAnchors = true,
		codeIds = true,
		parsePlugins = [],
		templates,
		defaultTemplate,
		selectTemplate,
		math = false,
		code,
		extensions: exts = [...extensions],
		region: region_mode = false
	} = given;

	let override_tags: readonly string[] = [];
	if (overrides === true) override_tags = DEFAULT_OVERRIDE_TAGS;
	else if (overrides) override_tags = overrides.tags ?? DEFAULT_OVERRIDE_TAGS;

	const outline = headings
		? {
				min: (typeof headings === 'object' ? headings.minDepth : undefined) ?? 2,
				max: (typeof headings === 'object' ? headings.maxDepth : undefined) ?? 4
			}
		: null;

	let math_renderer: MathRenderer | false | null = null;
	let installed: string | null = null;
	const installed_now = (): string => (installed ??= app_identity());
	let fixed_sig: string | null = null;
	let config_key: string[] | null = null;
	const doc_cache = new BuildCache<Kept>('markup');
	const docs_store = new RegionStore('docs');
	const fence_key = (): string[] =>
		(config_key ??= fence_config_key(cfg, pipeline, code?.cacheSalt, installed_now()));
	const doc_sig = (extensions_now: readonly MarkdownExtension[]) => {
		fixed_sig ??= [
			String(region_mode),
			String(read_as),
			String(headingIds),
			JSON.stringify(outline),
			JSON.stringify(override_tags),
			String(containers),
			String(tabs),
			String(headingAnchors),
			String(codeIds),
			cache_identity(parsePlugins),
			cache_identity({ templates, defaultTemplate, selectTemplate, math }),
			...fence_key()
		].join('\0');
		return [
			fixed_sig,
			pipeline.variants.map((g) => g.cache_key ?? '').join(','),
			extensions_now.map((e) => `${e.name}:${e.cache_key()}`).join(',')
		].join('\0');
	};

	const group: PreprocessorGroup = {
		name: 'ogygia-markdown',
		async markup(input: { content: string; filename?: string }) {
			const path = (input.filename ?? '').split('?')[0]!;
			if (!exts.some((x) => path.endsWith(x))) return undefined;
			const filename = input.filename ?? '';

			const extensions_now = markdown_extensions();
			const lines_at = written_lines(extensions_now, input.content, path);
			await Promise.all(pipeline.variants.map((g) => g.ready?.() ?? Promise.resolve()));
			const doc_key = docs_store.key([
				doc_sig(extensions_now),
				content_css_key(path),
				lines_at?.key ?? '',
				input.content
			]);
			const hit = doc_cache.get(doc_key);
			const kept_sections = section_files.file(doc_key);
			if (
				hit &&
				unchanged(hit.deps, hit.stamps) &&
				(kept_sections === null || fs.existsSync(kept_sections))
			)
				return { code: hit.code, map: undefined, dependencies: hit.deps };

			let raw = input.content;
			let inject_tabs = false;
			let tab_lines: readonly number[] | null = null;
			let box_lines: readonly number[] | null = null;
			if (tabs) {
				const t = transform_tabs(raw);
				raw = t.code;
				tab_lines = t.from;
				inject_tabs = t.used && !TAB_IMPORT_RE.test(raw);
			}
			if (containers) {
				const c = container_lines(raw);
				raw = c.code;
				box_lines = c.from;
			}
			const written_at = (line: number): readonly [number, number] => {
				let at = line - 1;
				if (box_lines) at = mapped_line(box_lines, at);
				if (tab_lines) at = mapped_line(tab_lines, at);
				return lines_at ? lines_at.at(at + 1) : [at + 1, 0];
			};

			const doc = document_plugin(raw.replace(CR_G, '\n'), {
				file: path,
				heading_ids: headingIds,
				headings: outline,
				anchors: headingAnchors,
				code_ids: codeIds,
				overrides: override_tags,
				written: written_at
			});
			const region_page =
				region_mode && path.endsWith('.md') && !inject_tabs && !override_tags.length;
			const reader: TemplateReader = read_as ?? (region_page ? 'data' : 'svelte');
			let result: CompileResult;
			let sections: PageSection[];
			try {
				const blocks = svelte_blocks(
					fence_highlighter(
						await get_highlighter(cfg),
						cfg,
						pipeline,
						fence_key(),
						doc.facts.code_id
					),
					reader
				);
				const highlighter = override_tags.includes('pre') ? slotted_pre(blocks) : blocks;
				math_renderer ??= typeof math === 'object' ? await load_math(math) : math;
				const session = new CompilerSession();
				const inputs = compile_inputs({
					filename: path,
					parse_plugins: [
						...parsePlugins,
						...extensions_now.flatMap((e) => e.parse ?? []),
						doc.plugin
					],
					highlight: highlighter,
					math: math_renderer,
					smart_punctuation: SMART_PUNCTUATION,
					templates,
					default_template: defaultTemplate,
					select_template: selectTemplate,
					frontmatter: {
						parse: (fm: string) => {
							const data = parse_yaml(fm);
							return is_mapping(data) ? data : {};
						}
					}
				});
				const parsed = session.parse(raw, inputs);
				await session.settle(parsed);
				sections = fold_sections(
					parsed_text(parsed, { code_blocks: false }).sections,
					outline ? doc.facts.headings : []
				);
				result = session.render(parsed, inputs);
			} catch (e) {
				if (e instanceof OgygiaError) throw e;
				throw new OgygiaError('content_markdown_compile_failed', {
					file: path,
					...error_at_or_start(e),
					message: e instanceof Error ? e.message : String(e)
				});
			}
			for (const w of result.warnings ?? []) {
				warn('content_markdown_warning', {
					file: path,
					line: w.start.line,
					column: w.start.column,
					code: w.code,
					message: w.message
				});
			}

			let compiled = doc.facts.finish(result.code);
			const extra: string[] = [];
			const reads: string[] = [...(result.dependencies ?? [])];
			const written: Record<string, string> = {};
			let dynamic = false;
			for (const ext of extensions_now) {
				if (!ext.finish) continue;
				const done = ext.finish(compiled, filename, result.metadata ?? {});
				compiled = done.code;
				extra.push(...done.lines);
				if (done.files) reads.push(...done.files);
				Object.assign(written, done.metadata);
				dynamic ||= done.dynamic;
			}
			compiled = with_metadata(
				compiled,
				result.metadata,
				{
					...result.metadata,
					...(outline ? { headings: doc.facts.headings } : {}),
					links: doc.facts.links
				},
				written
			);
			const island_code = transform_islands(compiled, filename);
			const base = island_code ?? compiled;
			const kept = (code: string): Kept =>
				reads.length ? { code, deps: reads, stamps: stamps_of(reads) } : { code };
			const keep = island_code == null && !result.warnings?.length;

			const lines: string[] = [];
			const src = source_line(filename);
			if (src) lines.push(src);
			lines.push(sections_line(path, doc_key, sections));
			lines.push(`export const __ogygia_css = ${JSON.stringify(content_css_key(path))};`);
			lines.push(...extra);
			if (region_page && island_code == null && !dynamic) {
				const emitted = try_region_emit(base, lines);
				if (emitted) {
					if (keep) {
						doc_cache.set(doc_key, kept(emitted.code));
						docs_store.set(doc_key, { html: emitted.html });
					}
					return { code: emitted.code, map: undefined, dependencies: reads };
				}
			}
			if (override_tags.length) lines.push(`import ${SLOT_TAG} from '@ogygia/content/slot';`);
			if (inject_tabs) lines.push(`import { TabGroup, Tab } from '@ogygia/content';`);
			const out = inject_module(base, lines);
			if (keep) doc_cache.set(doc_key, kept(out));
			return { code: out, map: undefined, dependencies: reads };
		}
	};

	register_island_scanner(
		(content, filename) => Promise.resolve(group.markup?.({ content, filename })),
		exts
	);

	return group;
}
