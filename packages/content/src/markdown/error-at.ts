import { highlight_error_at } from 'mdsvex/compile';

/** Where an error mdsvex threw points in the page: its line and column, each null when mdsvex
 *  gives none. */
export function error_at(e: unknown): { line: number | null; column: number | null } {
	const at = highlight_error_at(e);
	if (at) return at;
	const start = field(e, 'start');
	return {
		line: number_or_null(field(e, 'line')) ?? number_or_null(field(start, 'line')),
		column: number_or_null(field(e, 'column')) ?? number_or_null(field(start, 'column'))
	};
}

/** Where an error mdsvex threw points in the page, or the page's start where mdsvex gives no place. */
export function error_at_or_start(e: unknown): { line: number; column: number } {
	const at = error_at(e);
	return { line: at.line ?? 1, column: at.column ?? 0 };
}

function field(o: unknown, key: string): unknown {
	return typeof o === 'object' && o !== null ? Reflect.get(o, key) : undefined;
}

function number_or_null(value: unknown): number | null {
	return typeof value === 'number' ? value : null;
}
