import type { Heading } from '../index.ts';
import { OgygiaError } from '../messages/runtime.ts';
import { page_parse } from '../markdown/page-parse.ts';
import { error_at_or_start } from '../markdown/error-at.ts';
import {
	compiled_sections,
	fold_sections,
	is_heading,
	type PageSection
} from '../markdown/sections.ts';

export type IndexedPage = { source?: () => Promise<string>; meta?: unknown };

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
			line: error_at_or_start(e).line,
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

/** @heisenbench linear in page */
export function split_sections(page: IndexedPage): Promise<PageSection[]> {
	return page_sections(page, null);
}

export async function strip_prose(page: IndexedPage): Promise<string> {
	let out = '';
	for (const c of await split_sections(page)) {
		for (const part of [c.heading?.text ?? '', c.text]) if (part) out += out ? ` ${part}` : part;
	}
	return out;
}
