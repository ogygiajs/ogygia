// A page's section starts are unique and rising (#2281): two headings on one line would make one
// overwrite the other, so the rule names it instead.
import { describe, expect, it } from 'vitest';
import { section_starts_rise } from '../src/site/search-sections.ts';

describe('the section-starts rule', () => {
	it('holds for unique rising lines', () => {
		expect(section_starts_rise([2, 6, 20])).toBeNull();
	});

	it('names a line two headings share', () => {
		expect(section_starts_rise([6, 6, 20])).toBe(
			'heading 2 starts on line 6, not after heading 1 (line 6)'
		);
	});

	it('names a line that goes back', () => {
		expect(section_starts_rise([6, 4])).toBe(
			'heading 2 starts on line 4, not after heading 1 (line 6)'
		);
	});
});
