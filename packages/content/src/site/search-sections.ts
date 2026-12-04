import type { Heading } from '../index.ts';
import { OgygiaError } from '../messages/runtime.ts';
import { page_parse } from '../markdown/page-parse.ts';
import { compiled_sections, fold_sections, type PageSection } from '../markdown/sections.ts';

/** A page as the search index reads it: an entry's lazy `source` and its `meta` (`headings`). */
type IndexedPage = { source?: () => Promise<string>; meta?: unknown };

function headings_of(meta: unknown): Heading[] {
	if (meta && typeof meta === 'object' && 'headings' in meta) {
		const h = (meta as { headings: unknown }).headings;
		if (Array.isArray(h)) return h as Heading[];
	}
	return [];
}

async function parsed_sections(source: () => Promise<string>) {
	const text = await source();
	try {
		return page_parse(text).sections;
	} catch (e) {
		throw new OgygiaError('content_search_page_refused', {
			message: e instanceof Error ? e.message : String(e)
		});
	}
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
export async function split_sections(page: IndexedPage): Promise<PageSection[]> {
	const { source } = page;
	if (!source) return [];
	const compiled = compiled_sections.get(source);
	if (compiled) return [...compiled];
	return fold_sections(await parsed_sections(source), headings_of(page.meta));
}

/** A page's plain text, its headings with it, as the search index reads it. */
export async function strip_prose(page: IndexedPage): Promise<string> {
	let out = '';
	for (const c of await split_sections(page)) {
		for (const part of [c.heading?.text ?? '', c.text]) if (part) out += out ? ` ${part}` : part;
	}
	return out;
}
