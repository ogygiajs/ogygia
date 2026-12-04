/**
 * Markdown images, for `@ogygia/content`: a local `![alt](./harbor.jpg)` renders through `<Img>`, and
 * a frontmatter value that is a path to a local image (`cover: ./cover.jpg`) becomes a descriptor. A
 * body image or frontmatter URL on a host `image({ remote: { hosts } })` lists does too (fetched at
 * build, ./remote.ts); one on any other host stays a plain `<img>` or string.
 *
 * The two packages do not import each other. The image plugin offers a markdown extension on its
 * Vite plugin object (`api.ogygiaMarkdown`); `content()` holds it for as long as the config lists the
 * plugin, and its markdown preprocessor runs `parse` inside mdsvex and `finish` on mdsvex's output.
 * With no image plugin listed (or `markdown: false`) nothing is offered, and markdown images stay
 * plain `<img>`.
 *
 * @packageDocumentation
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { next_any_tag, tag_name } from '@ogygia/core/contract';
import { random } from '@ogygia/machine';
import { image_specifier } from './macro.ts';
import { RemoteHosts } from '../remote-hosts.ts';
import { is_listed, REMOTE_PREFIX, remote_src } from './remote.ts';
import { OgygiaError } from '../messages.ts';
import type {
	MARKDOWN_EXTENSION_API,
	MarkdownExtension,
	MarkdownFinish
} from '@ogygia/compiler/vite';
import type { ImagePluginOptions } from './options.ts';

/** A node of an mdsvex 1.x parse, as far as the image step reads one. */
export interface ImageNode {
	type: string;
	attrs: Record<string, unknown>;
	readonly pending: boolean;
	readonly first_child: ImageNode | null;
	remove(): void;
}

/** The mdsvex 1.x parse plugin: a local (or listed remote) markdown image → `<Og__Img>`. */
export interface ImageParse {
	name: string;
	image: {
		parse(
			node: ImageNode,
			ctx: { text(node: ImageNode): string; readonly filename: string | undefined }
		): () => void;
	};
}

/** The markdown extension content reads (compiler's `MarkdownExtension`, the one contract both
 *  packages compile against). */
export interface ImageMarkdownExtension extends MarkdownExtension<ImageParse> {
	/** One parse plugin, before content's own element overrides. */
	parse: readonly [ImageParse];
	/** After mdsvex: each image the parse marked → its import, frontmatter image paths →
	 *  descriptors. Returns the module-script lines to add, whether the body now renders `<Og__Img>`
	 *  (so it is a component, not static HTML), and every image file the document names (a kept
	 *  compile whose file is gone is compiled again). */
	finish: (code: string, filename: string) => MarkdownFinish & { files: string[] };
}

/** The Vite plugin `api` key content reads a markdown extension from. */
export const EXTENSION_API: typeof MARKDOWN_EXTENSION_API = 'ogygiaMarkdown';

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|avif|gif|svg|tiff?)$/i;
const NOT_LOCAL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i;
const METADATA_RE = /export const metadata = (\{.*?\});(?=\s*(?:\n|<\/script>|$))/s;
const COMPONENT = 'Og__Img';
const STATIC_TEXT_G = /[&<{}]/g;
const STATIC_TEXT: Readonly<Record<string, string>> = {
	'&': '&amp;',
	'<': '&lt;',
	'{': '&#123;',
	'}': '&#125;'
};

function static_text(text: string): string {
	return text.replace(STATIC_TEXT_G, (c) => STATIC_TEXT[c]!);
}

function is_local_image(src: string): boolean {
	return IMAGE_EXT_RE.test(src.split(/[?#]/)[0]!) && !NOT_LOCAL_RE.test(src);
}

function is_frontmatter_image(value: string): boolean {
	return (value.startsWith('./') || value.startsWith('../')) && IMAGE_EXT_RE.test(value);
}

function path_of_url(filename: string, src: string): string {
	const bare = src.split(/[?#]/)[0]!;
	try {
		return decodeURI(bare);
	} catch {
		throw new OgygiaError('image_path_malformed', { file: path.basename(filename), src });
	}
}

function local_specifier(filename: string, rel: string, shown: string): string {
	if (!path.isAbsolute(filename)) throw new OgygiaError('image_markdown_no_file', { src: shown });
	if (!fs.existsSync(path.resolve(path.dirname(filename), rel)))
		throw new OgygiaError('image_not_found', { file: path.basename(filename), src: shown });
	return rel.startsWith('.') ? rel : `./${rel}`;
}

function expression_end(text: string, open: number): number {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		const c = text[i];
		if (c === '"' || c === "'" || c === '`') {
			for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
		} else if (c === '{') depth++;
		else if (c === '}' && --depth === 0) return i;
	}
	return -1;
}

function raw_html(code: string): string {
	const next = /\{|<(script|style)\b|<!--/gi;
	let out = '';
	let at = 0;
	for (let m = next.exec(code); m !== null; m = next.exec(code)) {
		const i = m.index;
		if (m[0] === '{') {
			const end = expression_end(code, i);
			if (end === -1) break;
			out += code.slice(at, i) + ' '.repeat(end + 1 - i);
			at = end + 1;
			next.lastIndex = at;
			continue;
		}
		const close = m[1] ? new RegExp(`</${m[1]}`, 'gi') : /-->/g;
		close.lastIndex = next.lastIndex;
		if (close.exec(code) === null) break;
		next.lastIndex = close.lastIndex;
	}
	return out + code.slice(at);
}

function refuse_html_images(filename: string, code: string): void {
	if (!/<img/i.test(code)) return;
	const html = raw_html(code);
	for (let tag = next_any_tag(html, 0); tag !== null; tag = next_any_tag(html, tag.next)) {
		if (tag_name(html, tag) !== 'img') continue;
		const src = tag.attr('src');
		if (src !== undefined && is_local_image(src))
			throw new OgygiaError('image_markdown_html', { file: path.basename(filename), src });
	}
}

let code_hash: string | undefined;

function shipped_code(): string {
	if (code_hash !== undefined) return code_hash;
	let top = path.dirname(fileURLToPath(import.meta.url));
	while (!fs.existsSync(path.join(path.dirname(top), 'package.json'))) {
		const up = path.dirname(top);
		if (up === top) break;
		top = up;
	}
	const h = crypto.createHash('sha256');
	for (const rel of fs.readdirSync(top, { recursive: true, encoding: 'utf8' }).sort()) {
		const p = path.join(top, rel);
		if (!fs.statSync(p).isFile()) continue;
		h.update(rel);
		h.update('\0');
		h.update(fs.readFileSync(p));
		h.update('\0');
	}
	return (code_hash = h.digest('base64url').slice(0, 16));
}

/** One markdown image node, rewritten to the image component when it is local or listed; `mark`
 *  names the attribute that carries its import to `finish`.
 *  @heisenbench linear in node */
export function rewrite_image(
	node: ImageNode,
	ctx: { text(node: ImageNode): string; readonly filename: string | undefined },
	hosts: RemoteHosts | null,
	mark: string
): void {
	const src = node.attrs.src;
	const filename = ctx.filename;
	if (node.pending || !filename || typeof src !== 'string') return;
	if (!is_local_image(src) && !is_listed(src, hosts)) return;
	const spec = is_local_image(src)
		? image_specifier(local_specifier(filename, path_of_url(filename, src), src))
		: image_specifier(remote_src(new URL(src).href));
	const attributes: Record<string, string> = {
		alt: static_text(ctx.text(node)),
		[mark]: Buffer.from(spec).toString('base64url')
	};
	if (typeof node.attrs.title === 'string') attributes.title = static_text(node.attrs.title);
	while (node.first_child) node.first_child.remove();
	for (const k of Object.keys(node.attrs)) delete node.attrs[k];
	node.type = 'html';
	node.attrs.tag = COMPONENT;
	node.attrs.attributes = attributes;
}

/** The markdown extension `image(opts)` offers content, or `null` with `markdown: false`. */
export function markdown_extension(opts: ImagePluginOptions): ImageMarkdownExtension | null {
	if (opts.markdown === false) return null;
	const hosts = opts.remote ? new RemoteHosts(opts.remote.hosts) : null;
	const width = opts.markdown?.width;
	const animated = opts.markdown?.animated;
	const still = opts.presets?.prose ? 'prose' : undefined;
	const shown = (name: string): string => {
		if (animated === undefined) {
			if (still) return ` preset="${still}"`;
			return width === undefined ? '' : ` width={${width}}`;
		}
		const moving = `${name}.animated`;
		const preset = ` preset={${moving} ? ${JSON.stringify(animated)} : ${still ? JSON.stringify(still) : 'undefined'}}`;
		return still || width === undefined
			? preset
			: `${preset} width={${moving} ? undefined : ${width}}`;
	};
	const key = `${shipped_code()}:${JSON.stringify(opts)}`;
	const mark = `og-image-${random.uuid()}`;
	const marked_g = new RegExp(` ${mark}="([A-Za-z0-9_-]+)"`, 'g');
	const parse: ImageParse = {
		name: '@ogygia/image',
		image: {
			parse: (node, ctx) => () => rewrite_image(node, ctx, hosts, mark)
		}
	};
	return {
		name: '@ogygia/image',
		cache_key: () => key,
		parse: [parse],
		finish: (code, filename) => {
			const lines: string[] = [];
			const files: string[] = [];
			const file_of = (spec: string): string =>
				path.resolve(path.dirname(filename), spec.slice(0, spec.lastIndexOf('?')));
			refuse_html_images(filename, code);
			let marked = 0;
			code = code.replace(marked_g, (_, payload: string) => {
				const spec = Buffer.from(payload, 'base64url').toString('utf8');
				const name = `__og_md_image_${marked++}`;
				lines.push(`import ${name} from ${JSON.stringify(spec)};`);
				if (!spec.startsWith(REMOTE_PREFIX)) files.push(file_of(spec));
				return ` of={${name}}${shown(name)}`;
			});
			if (marked) lines.unshift(`import ${COMPONENT} from '@ogygia/image/Img.svelte';`);
			const meta = METADATA_RE.exec(code);
			if (meta) {
				let data: unknown;
				try {
					data = JSON.parse(meta[1]!);
					// oxlint-disable-next-line ogygia/no-silent-failures -- not JSON: mdsvex wrote something else, and frontmatter images are only read from its JSON form
				} catch {
					return { code, lines, dynamic: marked > 0, files };
				}
				let n = 0;
				const names: string[] = [];
				const emit = (value: unknown): string => {
					if (typeof value === 'string' && is_frontmatter_image(value)) {
						const spec = image_specifier(local_specifier(filename, value, value));
						const name = `__og_fm_image_${n++}`;
						names.push(name);
						lines.push(`import ${name} from ${JSON.stringify(spec)};`);
						files.push(file_of(spec));
						return name;
					}
					if (typeof value === 'string' && is_listed(value, hosts)) {
						const spec = image_specifier(remote_src(new URL(value).href));
						const name = `__og_fm_image_${n++}`;
						names.push(name);
						lines.push(`import ${name} from ${JSON.stringify(spec)};`);
						return name;
					}
					if (Array.isArray(value)) return `[${value.map(emit).join(',')}]`;
					if (value !== null && typeof value === 'object')
						return `{${Object.entries(value)
							.map(([k, v]) => `${JSON.stringify(k)}:${emit(v)}`)
							.join(',')}}`;
					return JSON.stringify(value);
				};
				const js = emit(data);
				if (names.length)
					code = `${code.slice(0, meta.index)}export const metadata = ${js};${code.slice(meta.index + meta[0].length)}`;
			}
			return { code, lines, dynamic: marked > 0, files };
		}
	};
}
