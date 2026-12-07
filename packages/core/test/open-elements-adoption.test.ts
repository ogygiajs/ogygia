import { describe, expect, test } from 'vitest';
import { OpenElements } from '../src/open-elements.ts';

/** The model after `tags` (start tags, or `/name` for an end tag), read in a body. */
function read(tags: readonly string[]): OpenElements {
	const open = new OpenElements(['html', 'body']);
	for (const t of tags) {
		if (t.startsWith('/')) open.end(t.slice(1));
		else open.start(t, false, false, 0);
	}
	return open;
}

const names = (open: OpenElements): string[] =>
	Array.from({ length: open.height }, (_, i) => open.name_at(i));

describe('a start tag for a formatting element the browser adopts away past a block (#2642)', () => {
	test.each([
		['a', 'div'],
		['a', 'p'],
		['a', 'section'],
		['nobr', 'div']
	])('<%s> past a <%s>: it closes the outer one, and the block stays open', (tag, block) => {
		const open = read([tag, block]);
		expect(open.would_close(tag), 'the outer element is what it closes').toBe(2);
		open.start(tag, false, false, 0);
		expect(open.taken_out, 'the outer element is taken out').toBe(2);
		expect(names(open)).toEqual(['html', 'body', '', block, tag]);
		expect(
			open.unsure,
			'the browser clones what sat between: the model says it is unsure'
		).not.toBe('');
	});

	test('<a> past a <span> closes the outer <a> and the <span> with it, as before', () => {
		const open = read(['a', 'span']);
		expect(open.would_close('a')).toBe(2);
		open.start('a', false, false, 0);
		expect(open.taken_out).toBe(-1);
		expect(names(open)).toEqual(['html', 'body', 'a']);
	});

	test('an </a> past a block closes nothing, as before', () => {
		const open = read(['a', 'div']);
		open.end('a');
		expect(open.cut).toBe(4);
		expect(names(open)).toEqual(['html', 'body', 'a', 'div']);
		expect(open.unsure).not.toBe('');
	});

	test('a tag after a take-out reports none of its own', () => {
		const open = read(['a', 'div', 'a']);
		open.start('b', false, false, 0);
		expect(open.taken_out).toBe(-1);
	});
});
