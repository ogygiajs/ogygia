import type { Heading } from '../index.ts';
import { OgygiaError } from '../messages/runtime.ts';
import { page_parse } from '../markdown/page-parse.ts';
import { compiled_sections, fold_sections, type PageSection } from '../markdown/sections.ts';

type IndexedPage = { source?: () => Promise<string>; meta?: unknown };

function is_heading(value: unknown): value is Heading {
	return (
		typeof value === 'object' &&
		value !== null &&
		'depth' in value &&
		(value.depth === 2 || value.depth === 3 || value.depth === 4) &&
		'id' in value &&
		typeof value.id === 'string' &&
		'text' in value &&
		typeof value.text === 'string'
	);
}

function headings_of(meta: unknown): Heading[] {
	if (typeof meta !== 'object' || meta === null || !('headings' in meta)) return [];
	return Array.isArray(meta.headings) ? meta.headings.filter(is_heading) : [];
}

async function parsed_sections(source: () => Promise<string>, page: string | null) {
	const text = await source();
	try {
		return page_parse(text).sections;
	} catch (e) {
		throw new OgygiaError('content_search_page_refused', {
			page,
			line:
				typeof e === 'object' && e !== null && 'line' in e && typeof e.line === 'number'
					? e.line
					: null,
			message: e instanceof Error ? e.message : String(e)
		});
	}
}

export async function page_sections(
	page: IndexedPage,
	name: string | null
): Promise<PageSection[]> {
	const { source } = page;
	if (!source) return [];
	const compiled = compiled_sections.get(source);
	if (compiled) return [...(await compiled())];
	return fold_sections(await parsed_sections(source, name), headings_of(page.meta));
}

/**
 * Split a page into `{ heading, text }` chunks: the lead, then one per collected heading
 * (`meta.headings`), each with the plain text mdsvex reads under it up to the next one. A page
 * `markdown()` compiled brings the chunks its compile read, so it is not parsed again; another
 * source's text is parsed once here. A collected heading the page does not show keeps its chunk,
 * with no text.
 *
 * @heisenbench linear in page
 */
export function split_sections(page: IndexedPage): Promise<PageSection[]> {
	return page_sections(page, null);
}

/** A page's plain text, its headings with it, as the search index reads it. */
export async function strip_prose(page: IndexedPage): Promise<string> {
	let out = '';
	for (const c of await split_sections(page)) {
		for (const part of [c.heading?.text ?? '', c.text]) if (part) out += out ? ` ${part}` : part;
	}
	return out;
}
