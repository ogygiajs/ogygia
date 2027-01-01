import { describe, expect, test } from 'vitest';
import { fc, fuzz, parse_document } from '@ogygia/config/html-fuzz';
import { MarkupCursor } from '../src/markup-walk.ts';
import { ATTRS_MARK, OpenElements } from '../src/open-elements.ts';

/** The model after `tags` (start tags, or `/name` for an end tag), read in a body. */
function read(tags: readonly string[]): OpenElements {
	const open = new OpenElements(['html', 'body']);
	for (const t of tags) {
		if (t.startsWith('/')) open.end(t.slice(1));
		else open.start(t, false, false, 0);
	}
	return open;
}

const blocks = (n: number): string[] => Array.from({ length: n }, () => 'div');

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
		expect(open.unsure, 'only blocks sat above it: the stack is the browser’s').toBe('');
	});

	test.each([[['a', 'span', 'div']], [['a', 'div', 'span']], [['a', 'div', 'em', 'span']]])(
		'%j then <a>: the browser drops or reopens what is neither a block nor kept, so the model is unsure',
		(tags) => {
			const open = read(tags);
			open.start('a', false, false, 0);
			expect(open.unsure).not.toBe('');
		}
	);

	test('a marked <a> adopted past a block: the browser copies it into the block, so the model is unsure', () => {
		const open = new OpenElements(['html', 'body']);
		open.start('a', false, false, ATTRS_MARK);
		open.start('div', false, false, 0);
		open.start('a', false, false, 0);
		expect(open.unsure).not.toBe('');
	});

	test('<a> past a <span> closes the outer <a> and the <span> with it, as before', () => {
		const open = read(['a', 'span']);
		expect(open.would_close('a')).toBe(2);
		open.start('a', false, false, 0);
		expect(open.taken_out).toBe(-1);
		expect(names(open)).toEqual(['html', 'body', 'a']);
	});

	test.each([['a'], ['b'], ['nobr']])(
		'a </%s> past a block takes the element out, and the block stays open',
		(tag) => {
			const open = read([tag, 'div', `/${tag}`]);
			expect(open.taken_out).toBe(2);
			expect(names(open)).toEqual(['html', 'body', '', 'div']);
			expect(open.unsure).toBe('');
		}
	);

	test('an exact adoption is a doubt that ends at once: what was open around it is rebuilt, what opens after is not', () => {
		const open = read(['a', 'div']);
		const before = open.doubts;
		open.end('a');
		expect(open.doubts).toBe(before + 1);
		expect(open.doubt).toBe(-1);
	});

	test('an </a> past a block with a <span> above it: the browser drops the span too, so the model is unsure', () => {
		const open = read(['a', 'div', 'span', '/a']);
		expect(open.unsure).not.toBe('');
	});

	test.each([
		['a', 'a'],
		['a', '/a'],
		['nobr', 'nobr'],
		['nobr', '/nobr'],
		['b', '/b']
	])('<%s> then %s past seven blocks takes it out, sure', (tag, then) => {
		const open = read([tag, ...blocks(7), then]);
		expect(open.taken_out).toBe(2);
		expect(open.unsure).toBe('');
	});

	test.each([
		['a', 'a', 8],
		['a', 'a', 9],
		['a', '/a', 8],
		['a', '/a', 9],
		['nobr', 'nobr', 8],
		['nobr', '/nobr', 9],
		['b', '/b', 8]
	])(
		'<%s> then %s past %i blocks: the browser stops after eight rounds and leaves a copy open, so the model is unsure',
		(tag, then, n) => {
			const open = read([tag, ...blocks(n), then]);
			expect(open.unsure).not.toBe('');
		}
	);

	test('an </a> past a <td> is ignored', () => {
		const open = read(['a', 'table', 'tbody', 'tr', 'td', '/a']);
		expect(open.taken_out).toBe(-1);
		expect(names(open)).toEqual(['html', 'body', 'a', 'table', 'tbody', 'tr', 'td']);
	});

	test('a tag after a take-out reports none of its own', () => {
		const open = read(['a', 'div', 'a']);
		open.start('b', false, false, 0);
		expect(open.taken_out).toBe(-1);
	});
});

const ADOPTION_TAGS = [
	'a',
	'nobr',
	'b',
	'em',
	'i',
	'div',
	'p',
	'section',
	'ul',
	'li',
	'button',
	'h3',
	'span',
	'x-y',
	'object',
	'marquee',
	'table',
	'tbody',
	'tr',
	'td',
	'template',
	'caption',
	'form'
];

const ADOPTION_PIECES = fc.array(
	fc.oneof(
		{ weight: 4, arbitrary: fc.constantFrom(...ADOPTION_TAGS).map((t) => `<${t}>`) },
		{ weight: 3, arbitrary: fc.constantFrom(...ADOPTION_TAGS).map((t) => `</${t}>`) },
		{ weight: 2, arbitrary: fc.constantFrom('<a>', '</a>', '<nobr>', '</nobr>', '<b>', '</b>') },
		{ weight: 1, arbitrary: fc.integer({ min: 6, max: 12 }).map((n) => '<div>'.repeat(n)) },
		{ weight: 2, arbitrary: fc.constant('x') }
	),
	{ minLength: 1, maxLength: 48 }
);

function with_reopened(open: OpenElements, taken = false): string[] {
	const out: string[] = [];
	for (let i = 0; i <= open.height; i++) {
		out.push(...open.reopened(i));
		if (i < open.height && (taken || open.name_at(i) !== '')) out.push(open.name_at(i));
	}
	return out;
}

/** Does the model's stack name the browser's path, where an element the model took out (`''`)
 *  may stand for one the browser keeps as an ancestor (a `</form>` leaves its form around what
 *  follows) or for none (an adopted `<a>` moves the block out of it)? */
function matches(model: readonly string[], browser: readonly string[]): boolean {
	const at = (i: number, j: number): boolean => {
		if (i === model.length) return j === browser.length;
		if (model[i] === '') return at(i + 1, j) || (j < browser.length && at(i + 1, j + 1));
		return j < browser.length && model[i] === browser[j] && at(i + 1, j + 1);
	};
	return at(0, 0);
}

const IMPLIED: ReadonlySet<string> = new Set(['tbody', 'tr', '#text', '#comment']);

type Parsed = {
	nodeName: string;
	childNodes?: Parsed[];
	content?: Parsed;
	attrs?: { name: string; value: string }[];
};

/** The elements open around a probe at the end of `html`, as parse5 builds them, leaving out the
 *  ones the parser makes up (a table's `tbody` and `tr`), which the model never counts. */
function browser_stack(html: string): string[] {
	const doc = parse_document(
		`<!doctype html><html><head></head><body>${html}<template id="probe"></template></body></html>`
	) as unknown as Parsed;
	const path: string[] = [];
	const walk = (n: Parsed): boolean => {
		if (n.nodeName === 'template' && n.attrs?.some((a) => a.name === 'id' && a.value === 'probe'))
			return true;
		for (const c of [...(n.childNodes ?? []), ...(n.content?.childNodes ?? [])]) {
			path.push(c.nodeName);
			if (walk(c)) return true;
			path.pop();
		}
		return false;
	};
	walk(doc);
	return path.slice(0, -1).filter((n) => !IMPLIED.has(n));
}

test('the model holds the browser’s open elements after every tag of pages of links, blocks, tables, templates and formatting elements, or says it is unsure', () => {
	fuzz(
		ADOPTION_PIECES,
		(pieces) => {
			for (let n = 1; n <= pieces.length; n++) {
				const html = `${pieces.slice(0, n).join('')}<x-z>`;
				const open = new OpenElements(['html', 'body']);
				for (const at = new MarkupCursor(html, open); at.next(););
				if (open.unsure !== '' || open.contested !== '') return;
				const model = with_reopened(open, true).filter((n) => !IMPLIED.has(n));
				const browser = browser_stack(html);
				expect(matches(model, browser), `${html}\n${model.join(' ')}\n${browser.join(' ')}`).toBe(
					true
				);
			}
		},
		{ runs: 2000 }
	);
});

/** The model's open elements after `html` (in a body, with an `<x-z>` after it), the formatting
 *  elements it opened again in their places, or `null` when it says it is unsure. */
function model_stack(html: string): string[] | null {
	const open = new OpenElements(['html', 'body']);
	for (const at = new MarkupCursor(`${html}<x-z>`, open); at.next(););
	if (open.unsure !== '' || open.contested !== '') return null;
	return with_reopened(open, true).filter((n) => !IMPLIED.has(n));
}

describe('the list of formatting elements the browser opens again, and its markers', () => {
	test.each([
		[
			'a heading after a <p> it closes closes the heading the <p> was in (#2648)',
			'<h3><p><h3>x',
			['html', 'body', 'h3', 'x-z']
		],
		[
			'a heading after a <p> it closes closes the heading below an element adopted away (#2648)',
			'<h3><nobr><p><nobr><h3>x',
			['html', 'body', 'h3', 'nobr', 'x-z']
		],
		[
			'a </template> clears the list only back to its last marker, so an <a> before an inner <marquee> opens again after it (#2649)',
			'<template><a><marquee></template>x',
			['html', 'body', 'a', 'x-z']
		],
		[
			'a formatting element from before a marker that outlived its element does not open again (#2649)',
			'<p><b><template><td></template></p>x',
			['html', 'body', 'x-z']
		],
		[
			'an <a> from before a marker that outlived its element is not closed by a new <a> (#2649)',
			'<a><template><td></template><a>x',
			['html', 'body', 'a', 'a', 'x-z']
		],
		[
			'an end tag for a formatting element from before a marker that outlived its element closes it as any other end tag does, never past a block (#2649)',
			'<b><template><td></template><div></b>x',
			['html', 'body', 'b', 'div', 'x-z']
		],
		[
			'formatting elements a block closed open again in the order they were opened (#2650)',
			'<div><a><b><i></b></div>x',
			['html', 'body', 'a', 'i', 'x-z']
		],
		[
			'a </table> in a <template>’s <caption> closes the caption (#2651)',
			'<template><caption></table>x',
			['html', 'body', 'template', 'x-z']
		]
	])('%s', (_, html, browser) => {
		expect(browser_stack(`${html}<x-z>`), 'the browser’s open elements').toEqual(browser);
		expect(model_stack(html), 'the model’s, sure').toEqual(browser);
	});

	test('a <form> in a <template> of table rows is read as in a table', () => {
		const html = '<template><td></td><form>';
		expect(browser_stack(`${html}<x-z>`), 'the parser drops the form').toEqual([
			'html',
			'body',
			'template',
			'x-z'
		]);
		const model = model_stack(html);
		expect(model === null || matches(model, browser_stack(`${html}<x-z>`)), String(model)).toBe(
			true
		);
	});
});

const MARKER_TAGS = [
	'a',
	'b',
	'i',
	'em',
	'p',
	'h2',
	'h3',
	'div',
	'span',
	'template',
	'marquee',
	'object',
	'table',
	'caption',
	'tr',
	'td',
	'th'
];

const MARKER_PIECES = fc.array(
	fc.oneof(
		{ weight: 4, arbitrary: fc.constantFrom(...MARKER_TAGS).map((t) => `<${t}>`) },
		{ weight: 3, arbitrary: fc.constantFrom(...MARKER_TAGS).map((t) => `</${t}>`) },
		{ weight: 2, arbitrary: fc.constant('x') }
	),
	{ minLength: 1, maxLength: 24 }
);

test('the model holds the browser’s open elements after every tag of pages of markers, headings, template table parts and formatting elements, or says it is unsure', () => {
	fuzz(
		MARKER_PIECES,
		(pieces) => {
			for (let n = 1; n <= pieces.length; n++) {
				const html = pieces.slice(0, n).join('');
				const model = model_stack(html);
				if (model === null) return;
				const browser = browser_stack(`${html}<x-z>`);
				expect(matches(model, browser), `${html}\n${model.join(' ')}\n${browser.join(' ')}`).toBe(
					true
				);
			}
		},
		{ runs: 3000 }
	);
});
