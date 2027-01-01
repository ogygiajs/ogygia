import {
	HeadingIdError,
	type NodeView,
	type ParsePlugin,
	type PluginContext
} from 'mdsvex/compile';
import { random } from '@ogygia/machine';
import { attr, fnv1a32 } from '@ogygia/core/plugin/utils';
import type { Heading, LinkRef } from '../index.ts';
import { OgygiaError } from '../messages/build.ts';
import { slugify } from './slug.ts';

const EXPLICIT_ID = /^\{#([A-Za-z0-9_:-]+)\}$/;
const WS_G = /\s+/g;
const BRACE_OPEN_G = /\{/g;
const BRACE_CLOSE_G = /\}/g;
/** An `&` that starts no character reference: source text keeps the ones its author wrote. */
const LOOSE_AMP_G = /&(?!#\d{1,7};|#[xX][\da-fA-F]{1,6};|[A-Za-z][A-Za-z\d]{1,31};)/g;
const LT_G = /</g;
const PERMALINK_LABEL = `og-permalink-${random.uuid()}-`;
const PERMALINK_LABEL_G = new RegExp(` aria-label="${PERMALINK_LABEL}(\\d+)"`, 'g');
const OUTLINE_DEPTHS: readonly Heading['depth'][] = [2, 3, 4];
const EXTERNAL_URL = /^https?:/;

// @why a scrollable <pre> needs a tab stop to scroll by keyboard, and Svelte warns on one (test: test/markdown.test.ts › a code block keeps its tab stop and the page compiles with no warning about it)
export const TAB_STOP_OK = '<!-- svelte-ignore a11y_no_noninteractive_tabindex -->';

/** Markup with each `{` and `}` as its character reference, so Svelte reads them as text. */
export function escape_braces(markup: string): string {
	return markup.replace(BRACE_OPEN_G, '&#123;').replace(BRACE_CLOSE_G, '&#125;');
}

const TEMPLATE_SPECIAL_G = /[\\`]|\$(?=\{)/g;

/** Who reads the template a page compiles to: Svelte compiles it, or the region emit serializes it
 *  as data (INVARIANTS · REGION-DATA). */
export type TemplateReader = 'svelte' | 'data';

/** Markup as one Svelte `{@html}` tag: Svelte compiles it as a single node, not a node per tag.
 *  Only for a template Svelte reads; a template read as data keeps its markup (INVARIANTS ·
 *  REGION-DATA). */
export function as_html_tag(markup: string): string {
	return `{@html \`${markup.replace(TEMPLATE_SPECIAL_G, '\\$&')}\`}`;
}

/** Source text as inert markup: a bare `&` and `<` escaped, a character reference the author
 *  wrote kept as written, and braces as their references, so it shows as written and runs
 *  nothing. */
function inert_text(text: string): string {
	return escape_braces(text.replace(LOOSE_AMP_G, '&amp;').replace(LT_G, '&lt;'));
}

/** A code block's id hash (core's `fnv1a32`, base36). The code chrome's client fallback matches
 *  it. */
export function hash_code(text: string): string {
	return fnv1a32(text).toString(36);
}

/** The component the element overrides render through. */
export const SLOT_TAG = 'Og__Slot';

/** The curated default set: links, images, code. Widen via `markdown: { overrides: { tags } }`. */
export const DEFAULT_OVERRIDE_TAGS = ['a', 'img', 'code'] as const;

type Slotted = { type: string; depth?: number; ordered?: boolean };

const SLOTTED: ReadonlyMap<string, Slotted> = new Map([
	['a', { type: 'link' }],
	['img', { type: 'image' }],
	['code', { type: 'code_span' }],
	['p', { type: 'paragraph' }],
	['em', { type: 'emphasis' }],
	['strong', { type: 'strong_emphasis' }],
	['del', { type: 'strikethrough' }],
	['sup', { type: 'superscript' }],
	['sub', { type: 'subscript' }],
	['blockquote', { type: 'block_quote' }],
	['ul', { type: 'list', ordered: false }],
	['ol', { type: 'list', ordered: true }],
	['li', { type: 'list_item' }],
	['hr', { type: 'thematic_break' }],
	['br', { type: 'hard_break' }],
	['h1', { type: 'heading', depth: 1 }],
	['h2', { type: 'heading', depth: 2 }],
	['h3', { type: 'heading', depth: 3 }],
	['h4', { type: 'heading', depth: 4 }],
	['h5', { type: 'heading', depth: 5 }],
	['h6', { type: 'heading', depth: 6 }]
]);

const TABLE_PARTS: readonly string[] = ['table', 'thead', 'tbody', 'tr', 'th', 'td'];

const OVERRIDABLE: ReadonlySet<string> = new Set([
	...SLOTTED.keys(),
	...TABLE_PARTS,
	'input',
	'pre'
]);

type DocumentOptions = {
	file: string;
	heading_ids: boolean;
	headings: { min: number; max: number } | null;
	anchors: boolean;
	code_ids: boolean;
	overrides: readonly string[];
	written: (line: number) => readonly [line: number, within: number];
};

type Placed = { at: readonly [number, number]; out: number };

const by_written = (a: Placed, b: Placed): number =>
	a.at[0] - b.at[0] || a.at[1] - b.at[1] || a.out - b.out;

type DocumentFacts = {
	headings: Heading[];
	links: LinkRef[];
	code_id: (code: string) => string | null;
	finish: (code: string) => string;
};

function tag_of(node: NodeView, depth: number | undefined): string | null {
	for (const [tag, s] of SLOTTED) {
		if (s.type !== node.type) continue;
		if (s.depth !== undefined && s.depth !== depth) continue;
		if (s.ordered !== undefined && s.ordered !== Boolean(node.attrs.ordered)) continue;
		return tag;
	}
	return null;
}

type Attributes = Record<string, string | boolean>;

function as_html(node: NodeView, tag: string, attributes: Attributes): void {
	for (const k of Object.keys(node.attrs)) delete node.attrs[k];
	node.type = 'html';
	node.attrs.tag = tag;
	node.attrs.attributes = attributes;
}

function slot(node: NodeView, tag: string, alt: string | null): void {
	const attributes: Attributes = { tag };
	for (const [k, v] of Object.entries(node.attrs)) {
		if (typeof v === 'string' && k !== 'tag' && k !== 'attributes') attributes[k] = inert_text(v);
	}
	const code = node.type === 'code_span' ? node.text_content : null;
	if (alt !== null) {
		attributes.alt = inert_text(alt);
		while (node.first_child) node.first_child.remove();
	}
	as_html(node, SLOT_TAG, attributes);
	if (code !== null) node.append('text', code);
}

/** A link's or image's title with its braces as their references: mdsvex writes it as written,
 *  and Svelte would run a `{…}` in it. */
function inert_title(node: NodeView): void {
	const title = node.attrs.title;
	if (typeof title === 'string') node.attrs.title = escape_braces(title);
}

function trim_end(node: NodeView, ctx: PluginContext): void {
	const tail = node.last_child;
	if (tail?.type !== 'text') return;
	const text = ctx.text(tail);
	const kept = text.trimEnd();
	if (kept === text) return;
	tail.remove();
	if (kept) node.append('text', kept);
}

/** The plugin for one document, and what it collects. `source` is the text mdsvex parses.
 *  @heisenbench linear in source */
export function document_plugin(
	source: string,
	o: DocumentOptions
): { plugin: ParsePlugin; facts: DocumentFacts } {
	for (const tag of o.overrides) {
		if (!OVERRIDABLE.has(tag)) {
			throw new OgygiaError('content_overrides_tag_unknown', {
				tag,
				known: [...OVERRIDABLE].join(', ')
			});
		}
	}
	const slotted = new Set(o.overrides);
	const headings: Heading[] = [];
	const links: LinkRef[] = [];
	const labels: string[] = [];
	const code_ids = new Map<string, string[]>();
	const stack: Array<{ depth: number; id: string }> = [];
	const owners = new Map<string, string>();
	const scopes: Array<Placed & { id: string }> = [];
	const fences: Array<Placed & { code: string }> = [];
	const place = (node: NodeView): Placed => {
		const out = node.position?.start.line ?? 0;
		return { at: o.written(out), out };
	};

	const later: Array<() => void> = [];
	const overridden = (node: NodeView, alt: string | null = null): void => {
		if (!slotted.size || node.pending) return;
		const tag = tag_of(node, node.depth);
		if (tag !== null && slotted.has(tag)) later.push(() => slot(node, tag, alt));
	};
	const slug_source = (node: NodeView, ctx: PluginContext): string => {
		let out = '';
		for (let c = node.first_child; c; c = c.next) {
			const at = c.type === 'mustache' ? c.position : undefined;
			out += at?.end ? source.slice(at.start.offset, at.end.offset) : ctx.text(c);
		}
		return out;
	};

	const source_of = (node: NodeView): string | null => {
		const at = node.type === 'text' ? undefined : node.position;
		return at?.end ? source.slice(at.start.offset, at.end.offset) : null;
	};
	const alt_text = (node: NodeView, ctx: PluginContext): string => {
		let out = '';
		for (let c = node.first_child; c; c = c.next)
			out += source_of(c) ?? (c.first_child ? alt_text(c, ctx) : ctx.text(c));
		return out;
	};
	const keep_alt = (node: NodeView): void => {
		for (let c = node.first_child; c; c = c.next) {
			const text = source_of(c) ?? (c.first_child ? null : c.text_content);
			if (text === null) {
				keep_alt(c);
				continue;
			}
			while (c.first_child) c.first_child.remove();
			c.type = 'emphasis';
			c.append('text', inert_text(text));
		}
	};

	const fixed_id = (ctx: PluginContext, id: string, heading: string): string => {
		try {
			return ctx.id(id, { fixed: true });
		} catch (e) {
			if (!(e instanceof HeadingIdError)) throw e;
			throw new OgygiaError('content_heading_id_taken', {
				file: o.file,
				id,
				first: owners.get(id) ?? 'a heading before it',
				second: heading
			});
		}
	};

	const elements: ParsePlugin = {};
	for (const tag of slotted) {
		const type = SLOTTED.get(tag)?.type;
		if (type === undefined || type === 'link' || type === 'image' || type === 'heading') continue;
		elements[type] = { parse: (node: NodeView) => () => overridden(node) };
	}

	const assign_code_ids = (): void => {
		const written = [...scopes].sort(by_written);
		const ids = new Map<Placed, string>();
		const seen = new Set<string>();
		let s = -1;
		for (const f of [...fences].sort(by_written)) {
			while (s + 1 < written.length && by_written(written[s + 1]!, f) < 0) s++;
			const h = hash_code(f.code.replace(WS_G, ' ').trim());
			const base = s >= 0 ? `${written[s]!.id}-code-${h}` : `code-${h}`;
			let id = base;
			for (let n = 2; seen.has(id); n++) id = `${base}-${n}`;
			seen.add(id);
			ids.set(f, id);
		}
		for (const f of fences) {
			const id = ids.get(f);
			if (id === undefined) continue;
			const queue = code_ids.get(f.code);
			if (queue) queue.push(id);
			else code_ids.set(f.code, [id]);
		}
	};

	const plugin: ParsePlugin = {
		name: 'ogygia',
		document() {
			assign_code_ids();
			for (const run of later) run();
		},
		heading: {
			parse(node, ctx) {
				return () => {
					const depth = node.depth!;
					let explicit: string | null = null;
					const last = node.last_child;
					const span = last?.type === 'mustache' ? last.position : undefined;
					if (o.heading_ids && last && span?.end) {
						const m = EXPLICIT_ID.exec(source.slice(span.start.offset, span.end.offset));
						if (m) {
							explicit = m[1]!;
							last.remove();
							trim_end(node, ctx);
						}
					}
					const text = ctx.text(node).trim();
					const line = node.position?.start.line;
					const heading = `“${text}” (line ${line === undefined ? '?' : o.written(line)[0]})`;
					while (stack.length && stack[stack.length - 1]!.depth >= depth) stack.pop();
					let id: string | null = null;
					if (explicit !== null) id = fixed_id(ctx, explicit, heading);
					else if (o.headings) {
						const own = slugify(slug_source(node, ctx)) || 'section';
						const parent = stack.length ? stack[stack.length - 1]!.id : null;
						id = ctx.id(parent ? `${parent}-${own}` : own);
					}
					if (id === null) return;
					owners.set(id, heading);
					node.attrs.id = id;
					scopes.push({ ...place(node), id });
					stack.push({ depth, id });
					const outlined = OUTLINE_DEPTHS.find((d) => d === depth);
					if (
						o.headings &&
						outlined !== undefined &&
						outlined >= o.headings.min &&
						outlined <= o.headings.max
					) {
						headings.push({ depth: outlined, id, text });
					}
					if (o.anchors && depth >= 2) {
						node.attrs.class = node.attrs.class ? `${node.attrs.class} og-heading` : 'og-heading';
						labels.push(text ? `Permalink to “${text}”` : 'Permalink to this section');
						node.append('html', {
							tag: 'a',
							attributes: {
								class: 'og-heading-anchor',
								href: `#${id}`,
								'aria-label': `${PERMALINK_LABEL}${labels.length - 1}`
							}
						});
					}
					overridden(node);
				};
			}
		},
		link: {
			parse(node, ctx) {
				return () => {
					if (node.pending) return;
					inert_title(node);
					later.push(() => {
						const url = node.attrs.href;
						if (typeof url === 'string' && EXTERNAL_URL.test(url)) node.attrs.rel = 'nofollow';
					});
					const href = node.attrs.href;
					if (typeof href === 'string') {
						const line = node.position?.start.line;
						links.push({
							href,
							text: ctx.text(node).trim(),
							...(line !== undefined ? { line: o.written(line)[0] } : {})
						});
					}
					overridden(node);
				};
			}
		},
		image: {
			parse: (node, ctx) => () => {
				inert_title(node);
				overridden(node, alt_text(node, ctx));
				keep_alt(node);
			}
		},
		code_fence: {
			parse(node) {
				return () => {
					if (o.code_ids) fences.push({ ...place(node), code: node.text_content });
				};
			}
		},
		...elements,
		...(slotted.has('li') || slotted.has('input') ? list_item_handler(later, overridden) : {}),
		...(TABLE_PARTS.some((t) => slotted.has(t)) ? table_handlers(slotted, later) : {})
	};

	return {
		plugin,
		facts: {
			headings,
			links,
			code_id: (code) => code_ids.get(code)?.shift() ?? null,
			finish: (code) =>
				labels.length === 0
					? code
					: code.replace(PERMALINK_LABEL_G, (_, i: string) =>
							escape_braces(String(attr('aria-label', labels[Number(i)]!)))
						)
		}
	};
}

function list_item_handler(
	later: Array<() => void>,
	overridden: (node: NodeView) => void
): ParsePlugin {
	return {
		list_item: {
			parse: (node: NodeView) => () => {
				const checked: unknown = node.attrs.checked;
				if (typeof checked === 'boolean' && !node.pending) {
					later.push(() => {
						delete node.attrs.checked;
						node.prepend('text', ' ');
						node.prepend('html', {
							tag: SLOT_TAG,
							attributes: {
								tag: 'input',
								type: 'checkbox',
								...(checked ? { checked } : {}),
								disabled: true
							}
						});
					});
				}
				overridden(node);
			}
		}
	};
}

function table_handlers(slotted: ReadonlySet<string>, later: Array<() => void>): ParsePlugin {
	const element = (node: NodeView, tag: string, attributes: Attributes = {}): void =>
		slotted.has(tag)
			? as_html(node, SLOT_TAG, { tag, ...attributes })
			: as_html(node, tag, attributes);
	const cells = (row: NodeView, tag: string, align: readonly unknown[]): void => {
		let i = 0;
		for (let c = row.first_child; c; c = c.next) {
			if (c.type !== 'table_cell') continue;
			const a = align[i++];
			element(c, tag, typeof a === 'string' && a !== 'none' ? { align: a } : {});
		}
	};
	return {
		table_row: {
			parse: (node: NodeView) => () => {
				if (node.prev?.type === 'table_header' && !node.pending)
					node.wrap_from('html', { tag: 'tbody' });
			}
		},
		table: {
			parse: (table: NodeView) => () => {
				if (table.pending) return;
				later.push(() => {
					const alignments = table.attrs.alignments;
					const align: readonly unknown[] = Array.isArray(alignments) ? alignments : [];
					for (let part = table.first_child; part; part = part.next) {
						if (part.type === 'table_header') {
							const tr = part.wrap_inner('html');
							cells(tr, 'th', align);
							element(tr, 'tr');
							element(part, 'thead');
						} else if (part.type === 'html') {
							for (let row = part.first_child; row; row = row.next) {
								cells(row, 'td', align);
								element(row, 'tr');
							}
							element(part, 'tbody');
						}
					}
					element(table, 'table');
				});
			}
		}
	};
}
