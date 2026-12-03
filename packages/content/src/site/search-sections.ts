import type { Heading } from '../index.ts';
import { OgygiaError } from '../messages/runtime.ts';
import { page_parse, type ParsedHeading } from '../markdown/page-parse.ts';
import { slugify } from '../markdown/slug.ts';
import { strip_prose } from './search.ts';

declare const __OGYGIA_RULES__: boolean | undefined;
const RULES: boolean =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

const LINE_END_RE = /\r\n|\r|\n/;

function parsed_headings(source: string): readonly ParsedHeading[] {
	try {
		return page_parse(source).headings;
	} catch (e) {
		throw new OgygiaError('content_search_page_refused', {
			message: e instanceof Error ? e.message : String(e)
		});
	}
}

function pair_headings(
	headings: Heading[],
	parsed: readonly ParsedHeading[]
): (ParsedHeading | null)[] {
	let from = 0;
	return headings.map((h) => {
		const key = slugify(h.text);
		for (let i = from; i < parsed.length; i++) {
			const p = parsed[i]!;
			if (p.depth === h.depth && (p.id === h.id || slugify(p.text) === key)) {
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
		if (starts[i]! <= starts[i - 1]!)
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
			chunks.push({ heading: headings[i]!, text: '' });
			return;
		}
		next++;
		chunks.push({ heading: headings[i]!, text: text(p.end + 1, starts[next] ?? lines.length) });
	});
	return chunks.filter((c) => c.text || c.heading);
}
