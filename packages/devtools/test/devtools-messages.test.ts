/**
 * The devtools message tables (src/messages): each code words itself and links its page, and each
 * page reads as plain sentences (the docs' `/e` pages render it).
 */
import { describe, expect, it } from 'vitest';
import { DEVTOOLS_ERRORS, DEVTOOLS_WARNINGS } from '../src/messages/runtime.ts';
import { DEVTOOLS_BUILD_ERRORS, DEVTOOLS_BUILD_WARNINGS } from '../src/messages/build.ts';

const TABLES = {
	...DEVTOOLS_ERRORS,
	...DEVTOOLS_WARNINGS,
	...DEVTOOLS_BUILD_ERRORS,
	...DEVTOOLS_BUILD_WARNINGS
};

describe('the devtools messages', () => {
	it("each code's page reads as plain sentences: no { } or < outside backticks", () => {
		const bad = Object.entries(TABLES)
			.filter(([, m]) => /[{}<]/.test(m.details().replace(/`[^`]*`/g, '')))
			.map(([c]) => c);
		expect(bad).toEqual([]);
	});
});
