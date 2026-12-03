// A file's first highlight pays the highlighter's cold start (importing every language package):
// past a few seconds on a loaded CI runner, inside one test's limit. Warming the highlighter a file
// uses before its tests leaves each test timing only its own work.
import { beforeAll } from 'vitest';
import { highlight, type MarkdownHighlightOptions } from '../src/markdown/highlight.ts';

/** Before this file's tests: the highlighter `options` make, loaded (a long limit: it is the cold
 *  start, not a test). */
export function warm_highlighter(
	options: MarkdownHighlightOptions = {},
	lang = 'typescript'
): void {
	beforeAll(async () => {
		await highlight('', lang, options);
	}, 120_000);
}
