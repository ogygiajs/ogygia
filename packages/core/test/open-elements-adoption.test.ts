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
	'marquee'
];

const ADOPTION_PAGE = fc
	.array(
		fc.oneof(
			fc.constantFrom(...ADOPTION_TAGS).map((t) => `<${t}>`),
			fc.constantFrom(...ADOPTION_TAGS).map((t) => `</${t}>`),
			fc.constant('x')
		),
		{ maxLength: 14 }
	)
	.map((pieces) => `${pieces.join('')}<x-z>`);

function with_reopened(open: OpenElements): string[] {
	const out: string[] = [];
	for (let i = 0; i <= open.height; i++) {
		out.push(...open.reopened(i));
		if (i < open.height && open.name_at(i) !== '') out.push(open.name_at(i));
	}
	return out;
}

function browser_stack(html: string): string[] {
	const probe = parse_document(
		`<!doctype html><html><head></head><body>${html}<template id="probe"></template></body></html>`
	);
	type Node = {
		nodeName: string;
		parentNode?: Node | null;
		childNodes?: Node[];
		attrs?: { name: string; value: string }[];
	};
	const find = (n: Node): Node | null => {
		if (n.nodeName === 'template' && n.attrs?.some((a) => a.name === 'id' && a.value === 'probe'))
			return n;
		for (const c of n.childNodes ?? []) {
			const f = find(c);
			if (f !== null) return f;
		}
		return null;
	};
	const out: string[] = [];
	for (
		let p = find(probe as unknown as Node)?.parentNode;
		p && p.nodeName !== '#document';
		p = p.parentNode
	)
		out.unshift(p.nodeName);
	return out;
}

test('the model holds the browser’s open elements after links, blocks and formatting elements, or says it is unsure', () => {
	fuzz(
		ADOPTION_PAGE,
		(html) => {
			const open = new OpenElements(['html', 'body']);
			for (const at = new MarkupCursor(html, open); at.next(););
			if (open.unsure !== '' || open.contested !== '') return;
			expect(with_reopened(open), html).toEqual(browser_stack(html));
		},
		{ runs: 3000 }
	);
});
