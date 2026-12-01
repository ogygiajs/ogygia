import { AsyncLocalStorage } from 'node:async_hooks';
import { HEADING_LINES_DATA } from './remark-headings.ts';

/** The parsed lines (1-based, in the text mdsvex read) of one compile's collected headings. */
export class CompileHeadings {
	parsed: readonly (number | null)[] | null = null;

	/** Each heading's line (0-based) in the file's own source: `origin` maps a line of the text
	 *  mdsvex read back to the source line it came from (none: the text is the source). */
	source_lines(origin: readonly number[] | null): (number | null)[] {
		return (this.parsed ?? []).map((p) => {
			if (p === null) return null;
			if (!origin) return p - 1;
			return origin[p - 1] ?? null;
		});
	}
}

const compiles = new AsyncLocalStorage<CompileHeadings>();

/** Runs one compile with a place for its headings' lines. */
export function collecting_heading_lines<T>(seen: CompileHeadings, work: () => T): T {
	return compiles.run(seen, work);
}

/** A remark plugin, after the heading collector: hands its lines to the compile running it. */
export function remarkHeadingLines() {
	return (_tree: unknown, file: { data: Record<string, unknown> }): void => {
		const seen = compiles.getStore();
		const lines = file.data[HEADING_LINES_DATA];
		if (seen && Array.isArray(lines)) seen.parsed = lines as (number | null)[];
	};
}

/** The module line that carries the lines, read back by the markdown format. */
export function heading_lines_export(lines: readonly (number | null)[]): string {
	return `export const __ogygia_heading_lines = ${JSON.stringify(lines)};`;
}
