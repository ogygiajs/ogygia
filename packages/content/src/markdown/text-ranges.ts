import { highlight_error_at } from 'mdsvex/compile';
import { OgygiaError } from '../messages/build.ts';
import { page_parse, type PageParse } from './page-parse.ts';

function source_offset(src: string): (offset: number) => number {
	const crlf: number[] = [];
	for (let i = src.indexOf('\r\n'); i !== -1; i = src.indexOf('\r\n', i + 2))
		crlf.push(i - crlf.length);
	if (crlf.length === 0) return (offset) => offset;
	return (offset) => {
		let lo = 0;
		let hi = crlf.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (crlf[mid]! < offset) lo = mid + 1;
			else hi = mid;
		}
		return offset + lo;
	};
}

/** Where an error mdsvex threw points in the page: its line and column, or the page's start. */
export function error_at(e: unknown): { line: number; column: number } {
	const at = highlight_error_at(e);
	if (at) return at;
	const start = field(e, 'start');
	const line = number_or(field(e, 'line'), number_or(field(start, 'line'), 1));
	const column = number_or(field(e, 'column'), number_or(field(start, 'column'), 0));
	return { line, column };
}

function field(o: unknown, key: string): unknown {
	return typeof o === 'object' && o !== null ? Reflect.get(o, key) : undefined;
}

function number_or(value: unknown, fallback: number): number {
	return typeof value === 'number' ? value : fallback;
}

/**
 * Where mdsvex reads a markdown page's source as text, never as Svelte: its frontmatter, fenced
 * code and code spans, as `[start, end)` offsets. The compiler's macro check skips them: a call
 * written there is a sample. A page mdsvex refuses fails with `content_markdown_compile_failed`,
 * naming `file`, as its compile would.
 */
export function text_ranges(src: string, file: string): Array<readonly [number, number]> {
	let parsed: PageParse;
	try {
		parsed = page_parse(src);
	} catch (e) {
		throw new OgygiaError('content_markdown_compile_failed', {
			file,
			...error_at(e),
			message: e instanceof Error ? e.message : String(e)
		});
	}
	const source = source_offset(src);
	const ranges = parsed.frontmatter ? [...parsed.code, parsed.frontmatter] : parsed.code;
	return ranges.map(([start, end]) => [source(start), source(end)] as const);
}
