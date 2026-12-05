import type { Heading, LinkRef } from '../index.ts';
import { href_of, OUTLINE_TOKEN, type Collection, type Outline } from './outline.ts';
import { is_dimensioned } from './dimensions.ts';
import { OgygiaError } from '../messages/runtime.ts';
import { flights, STALE } from '@ogygia/machine';
import { escapeText as esc_html } from '@ogygia/core/plugin/utils';
import { markup_text } from '@ogygia/core/internal/instruments';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { slugify } from '../markdown/remark-headings.ts';

declare const __OGYGIA_RULES__: boolean | undefined;
const RULES: boolean =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

const NO_INDENTED_CODE = { disable: { null: ['codeIndented'] } };
const FRONTMATTER_BLOCK_RE = /^﻿?---\r?\n[\s\S]*?\r?\n---\r?\n?/;
const CODE_FENCE_G = /(`{3,}|~{3,})[\s\S]*?\1/g;
const INLINE_CODE_G = /`([^`]*)`/g;
const LT_G = /</g;
const MD_IMAGE_G = /!\[[^\]]*\]\([^)]*\)/g;
const MD_LINK_G = /\[([^\]]*)\]\([^)]*\)/g;
const HEADING_HASHES_G = /^#{1,6}\s+/gm;
const MD_MARKS_G = /[*_~>]/g;
const WS_G = /\s+/g;
const WS_RE = /\s+/;
const LINE_END_RE = /\r\n|\r|\n/;
const NOT_LINE_END_G = /[^\r\n]/g;
const EXPLICIT_ID_RE = /\s*\{#([^}]+)\}$/;

/** One searchable document — a page SECTION (split by heading), or the page lead. Mount-independent:
 *  stores `slug` + `anchor`, so href is computed per query with the caller's `base`. */
export type SearchDoc = {
	/** Stable id: `slug` or `slug#anchor`. */
	id: string;
	slug: string;
	/** Heading id to deep-link to, or empty for the page lead. */
	anchor: string;
	/** Page title. */
	title: string;
	/** Top-level nav group ("Start", "Reference"). */
	section: string;
	/** The heading this chunk sits under; empty for the page lead. */
	heading: string;
	/** Plain prose of the chunk (markdown syntax lightly stripped). */
	text: string;
};

/** One ranked hit — plain data, ready to render as a link. */
export type SearchHit = {
	href: string;
	slug: string;
	title: string;
	section: string;
	heading: string;
	/** Short excerpt of the matched chunk. */
	excerpt: string;
	score: number;
};

/** The engine adapter: build documents into a queryable index. Must run in node AND the browser. */
export type SearchEngine = {
	/** Lazy-load the engine library. Called before every build, so it must be cheap
	 *  once loaded. */
	init?(): Promise<void>;
	build(docs: SearchDoc[]): Promise<SearchIndex>;
};
export type SearchIndex = {
	query(q: string, opts: { limit: number; base: string }): Promise<SearchHit[]>;
};

export type SearchOptions = {
	/** Cap results (default 10). */
	limit?: number;
	/** Pre-filter: only these collections' shards are consulted (by handle identity). */
	in?: Collection[];
	/** Mount prefix for the hit hrefs (default `''`). */
	base?: string;
};

/** Light markdown/svx strip for index text: fences, tags, inline markers. Not a parser — good
 *  enough for tokenization. */
export function strip_prose(src: string): string {
	const literal = src
		.replace(FRONTMATTER_BLOCK_RE, '')
		.replace(CODE_FENCE_G, ' ')
		// (code is literal text: its `<` opens no tag)
		.replace(INLINE_CODE_G, (_, code: string) => code.replace(LT_G, ' '));
	// tags, comments and a script's or style's text out, cut where the browser cuts them
	return markup_text(literal)
		.replace(MD_IMAGE_G, ' ')
		.replace(MD_LINK_G, '$1')
		.replace(HEADING_HASHES_G, '')
		.replace(MD_MARKS_G, ' ')
		.replace(WS_G, ' ')
		.trim();
}

type MdNode = {
	type: string;
	depth?: number;
	value?: string;
	children?: MdNode[];
	position?: { start: { line: number }; end: { line: number } };
};

type ParsedHeading = { depth: number; key: string; id: string | null; start: number; end: number };

function text_of(node: MdNode): string {
	if (typeof node.value === 'string') return node.value;
	return (node.children ?? []).map(text_of).join('');
}

function parsed_headings(source: string): ParsedHeading[] {
	const body = source.replace(FRONTMATTER_BLOCK_RE, (fm) => fm.replace(NOT_LINE_END_G, ''));
	const found: ParsedHeading[] = [];
	const walk = (node: MdNode): void => {
		if (node.type === 'heading' && node.position) {
			const text = text_of(node).trim();
			const explicit = EXPLICIT_ID_RE.exec(text);
			found.push({
				depth: node.depth ?? 0,
				key: slugify(explicit ? text.slice(0, explicit.index) : text),
				id: explicit ? explicit[1] : null,
				start: node.position.start.line - 1,
				end: node.position.end.line - 1
			});
			return;
		}
		node.children?.forEach(walk);
	};
	walk(fromMarkdown(body, { extensions: [NO_INDENTED_CODE] }) as MdNode);
	return found;
}

function pair_headings(headings: Heading[], parsed: ParsedHeading[]): (ParsedHeading | null)[] {
	let from = 0;
	return headings.map((h) => {
		const key = slugify(h.text);
		for (let i = from; i < parsed.length; i++) {
			const p = parsed[i];
			if (p.depth === h.depth && (p.id === h.id || p.key === key)) {
				from = i + 1;
				return p;
			}
		}
		return null;
	});
}

/** The rule a page's section starts keep: each on a later line than the one before (null: kept). */
export function section_starts_rise(starts: readonly number[]): string | null {
	for (let i = 1; i < starts.length; i++)
		if (starts[i] <= starts[i - 1])
			return `heading ${i + 1} starts on line ${starts[i]}, not after heading ${i} (line ${starts[i - 1]})`;
	return null;
}

/**
 * Split a page's source into `{ heading, text }` chunks: the lead, then one per collected heading,
 * from where the markdown parser finds it in the source to the next one. A collected heading the
 * source does not show keeps its chunk, with no text.
 */
export function split_sections(
	source: string,
	headings: Heading[]
): { heading: Heading | null; text: string }[] {
	const lines = source.split(LINE_END_RE);
	const paired = pair_headings(headings, parsed_headings(source));
	const starts = paired.flatMap((p) => (p ? [p.start] : []));
	if (RULES) {
		const broken = section_starts_rise(starts);
		if (broken) throw new OgygiaError('content_search_section_starts', { detail: broken });
	}
	const text = (from: number, to: number) => strip_prose(lines.slice(from, to).join('\n'));
	const chunks: { heading: Heading | null; text: string }[] = [
		{ heading: null, text: text(0, starts[0] ?? lines.length) }
	];
	let next = 0;
	paired.forEach((p, i) => {
		if (!p) {
			chunks.push({ heading: headings[i], text: '' });
			return;
		}
		next++;
		chunks.push({ heading: headings[i], text: text(p.end + 1, starts[next] ?? lines.length) });
	});
	return chunks.filter((c) => c.text || c.heading);
}

/**
 * Build every searchable document for the outline's leaves (optionally scoped to collections): one
 * per section, keyed `slug#anchor` (the bare slug for the heading-less part, all of it in one
 * document), or one per data-only entry from its display fields. A dimensioned site indexes its
 * default coordinate only, so a fallback page is never a second hit.
 */
export async function build_docs(ol: Outline, only?: Collection[]): Promise<SearchDoc[]> {
	const docs: SearchDoc[] = [];
	const addrs = is_dimensioned(ol) ? await ol.canonicalAddresses() : await ol.addresses();
	for (const slug of addrs) {
		const hit = await ol.resolve(slug);
		if (!hit) continue;
		if (only && !only.includes(hit.collection)) continue;
		const entry = await hit.collection.get(hit.record.entryId);
		if (!entry) continue;
		const data = entry.data as { title?: string; summary?: string };
		const title = typeof data.title === 'string' ? data.title : slug;
		const headings = extract_headings(entry.meta);

		if (entry.source) {
			const chunks = split_sections(await entry.source(), headings);
			const by_key = new Map<string, SearchDoc>();
			for (const c of chunks) {
				const anchor = c.heading?.id ?? '';
				const id = anchor ? `${slug}#${anchor}` : slug;
				const existing = by_key.get(id);
				if (existing) {
					existing.text = `${existing.text} ${c.text}`.trim();
					continue;
				}
				const doc: SearchDoc = {
					id,
					slug,
					anchor,
					title,
					section: hit.record.section,
					heading: c.heading?.text ?? '',
					text: c.text
				};
				by_key.set(id, doc);
				docs.push(doc);
			}
		} else {
			const summary = typeof data.summary === 'string' ? data.summary : '';
			const extra = Object.values(entry.data)
				.filter((v): v is string => typeof v === 'string')
				.join(' ');
			docs.push({
				id: slug,
				slug,
				anchor: '',
				title,
				section: hit.record.section,
				heading: '',
				text: strip_prose(`${summary} ${extra}`)
			});
		}
	}
	return docs;
}

function extract_headings(meta: unknown): Heading[] {
	if (meta && typeof meta === 'object' && 'headings' in meta) {
		const h = (meta as { headings: unknown }).headings;
		if (Array.isArray(h)) return h as Heading[];
	}
	return [];
}

type OramaModule = typeof import('@orama/orama');

async function load_orama(): Promise<OramaModule> {
	try {
		return await import('@orama/orama');
	} catch {
		throw new OgygiaError('content_search_engine_missing');
	}
}

const ESC_RX = /[.*+?^${}()|[\]\\]/g;

/**
 * A match-centered excerpt with the query terms wrapped in `<mark>` — the window starts just before
 * the FIRST term occurrence (not the chunk start). Output is HTML-escaped first, so the consumer
 * renders it with `{@html}` safely; `<mark>` is the only markup.
 */
export function excerpt_of(text: string, terms: string[], span = 150): string {
	const lower = text.toLowerCase();
	let at = -1;
	for (const t of terms) {
		const i = lower.indexOf(t);
		if (i > -1 && (at === -1 || i < at)) at = i;
	}
	const start = at <= 40 ? 0 : at - 40;
	const window = text.slice(start, start + span);
	// One pass over the raw text (longest term first), escaping each piece as it is written: a term
	// never matches inside a mark or an entity. test/property-search-excerpt.test.ts.
	const any = terms
		.filter(Boolean)
		.sort((a, b) => b.length - a.length)
		.map((t) => t.replace(ESC_RX, '\\$&'))
		.join('|');
	const out: string[] = [];
	let from = 0;
	if (any)
		for (const m of window.matchAll(new RegExp(any, 'gi'))) {
			out.push(esc_html(window.slice(from, m.index)), `<mark>${esc_html(m[0])}</mark>`);
			from = m.index + m[0].length;
		}
	out.push(esc_html(window.slice(from)));
	return `${start > 0 ? '…' : ''}${out.join('')}${start + span < text.length ? '…' : ''}`;
}

/** Title-match re-rank: a hit whose TITLE carries the query outranks body matches, and the page
 *  itself outranks its sections (searching "snippet" puts the `{#snippet …}` page first). */
export function rerank(hits: SearchHit[], query: string): SearchHit[] {
	const q = query.toLowerCase();
	const terms = q.split(WS_RE).filter(Boolean);
	const scored = hits.map((h) => {
		const title = h.title.toLowerCase();
		const heading = (h.heading ?? '').toLowerCase();
		let m = 1;
		if (title.includes(q)) m *= 4;
		else if (terms.every((t) => title.includes(t))) m *= 2;
		if (heading && terms.every((t) => heading.includes(t))) m *= 1.5;
		if (!h.href.includes('#') && title.includes(q)) m *= 1.5;
		return { ...h, score: h.score * m };
	});
	return scored.sort((a, b) => b.score - a.score);
}

/**
 * The default engine: Orama (a dependency, loaded on first use) over the section documents,
 * title and heading boosted, then `rerank`ed. It fetches three times the limit, so `rerank` can lift
 * a page whose title is the query above a section the engine scored higher. Each document goes in
 * under its row, so two that share an id are both indexed.
 */
export function orama_engine(): SearchEngine {
	return new OramaEngine();
}

class OramaEngine implements SearchEngine {
	#mod: OramaModule | null = null;

	async init(): Promise<void> {
		this.#mod ??= await load_orama();
	}

	async build(docs: SearchDoc[]): Promise<SearchIndex> {
		this.#mod ??= await load_orama();
		return new OramaIndex(this.#mod, docs);
	}
}

const orama_db = (mod: OramaModule) =>
	mod.create({
		schema: { title: 'string', heading: 'string', text: 'string', section: 'string' }
	});

class OramaIndex implements SearchIndex {
	readonly #mod: OramaModule;
	readonly #db: ReturnType<typeof orama_db>;
	readonly #by_id = new Map<string, SearchDoc>();

	constructor(mod: OramaModule, docs: SearchDoc[]) {
		this.#mod = mod;
		this.#db = orama_db(mod);
		docs.forEach((d, i) => {
			const rid = String(i);
			this.#by_id.set(rid, d);
			// oxlint-disable-next-line typescript/no-floating-promises -- with no async components orama inserts at once (test: site.test.ts › orama's insert answers at once for the engine's schema)
			mod.insert(this.#db, {
				id: rid,
				title: d.title,
				heading: d.heading,
				text: d.text,
				section: d.section
			});
		});
	}

	async query(q: string, { limit, base }: { limit: number; base: string }): Promise<SearchHit[]> {
		const res = await this.#mod.search(this.#db, {
			term: q,
			limit: limit * 3,
			boost: { title: 3, heading: 2, text: 1 },
			tolerance: 1
		});
		const terms = q.toLowerCase().split(WS_RE).filter(Boolean);
		const hits: SearchHit[] = [];
		for (const h of res.hits) {
			const doc = this.#by_id.get(String(h.id));
			if (!doc) continue;
			hits.push({
				href: href_of(base, doc.slug) + (doc.anchor ? `#${doc.anchor}` : ''),
				slug: doc.slug,
				title: doc.title,
				section: doc.section,
				heading: doc.heading,
				excerpt: excerpt_of(doc.text, terms),
				score: h.score
			});
		}
		return rerank(hits, q).slice(0, limit);
	}
}

export type SearchBrain = (q: string, opts?: SearchOptions) => Promise<SearchHit[]>;

/**
 * Create `site.search`. The index builds on first query (single-flight), from ALL leaves (or the
 * scoped subset: each distinct scope gets its own index; `base` applies at query time). It is built
 * from one materialization of the outline, so a new one (the content changed) builds it again, and
 * a failed build is never kept. The same documents serialize to `search.json` (`site.emit.search`).
 */
export function create_search(ol: Outline, engine: SearchEngine): SearchBrain {
	const indexes = flights.keyed<{
		scope_id: string;
		from: unknown;
		in: Collection[] | undefined;
	}>()({
		name: 'content search index',
		key: ['scope_id'],
		ignore: {
			in: 'the collections scope_id spells',
			from: 'the materialization it was built from: the answer carries it, and one built from an older one is built again'
		},
		run: async (i) => {
			await engine.init?.();
			return { index: await engine.build(await build_docs(ol, i.in)), from: i.from };
		}
	});
	const token = (ol as { [OUTLINE_TOKEN]?: () => unknown })[OUTLINE_TOKEN];

	const search: SearchBrain = async (q, opts = {}) => {
		const query = q.trim();
		if (!query) return [];
		const limit = opts.limit ?? 10;
		const base = opts.base ?? '';
		const scope_id = opts.in ? opts.in.map((c) => scope_tag(c)).join(',') : '*';
		const from = token ? await token.call(ol) : null;
		const input = { scope_id, from, in: opts.in };
		const kept = indexes.peek({ scope_id });
		let built = await indexes.get(input, {
			fresh: kept?.kind === 'kept' && kept.answer.from !== from
		});
		if (built !== STALE && built.from !== from) built = await indexes.get(input, { fresh: true });
		// (a newer query's build took its place meanwhile: that one answers)
		if (built === STALE) return search(q, opts);
		return built.index.query(query, { limit, base });
	};
	return search;
}

const scope_tags = new WeakMap<object, number>();
let scope_seq = 0;
function scope_tag(c: Collection): number {
	let t = scope_tags.get(c);
	if (t === undefined) {
		t = ++scope_seq;
		scope_tags.set(c, t);
	}
	return t;
}

export type { LinkRef };
