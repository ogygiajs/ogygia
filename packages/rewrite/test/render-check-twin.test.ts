import { expect, test } from 'vitest';
import { fc, fuzz } from '@ogygia/config/html-fuzz';
import { RESTRUCTURES, plain_failure, settled_failure } from '../src/reversible.ts';

const TAGS = [
	'a',
	'nobr',
	'b',
	'i',
	'em',
	'div',
	'p',
	'section',
	'ul',
	'li',
	'h3',
	'span',
	'x-c',
	'table',
	'tbody',
	'tr',
	'td',
	'template',
	'svg',
	'foreignObject',
	'math',
	'mi',
	'button',
	'form',
	'select',
	'option',
	'dd',
	'caption',
	'object'
];
const PIECE = fc.oneof(
	{ weight: 5, arbitrary: fc.constantFrom(...TAGS).map((t) => `<${t}>`) },
	{ weight: 4, arbitrary: fc.constantFrom(...TAGS).map((t) => `</${t}>`) },
	{
		weight: 2,
		arbitrary: fc.constantFrom(
			'x',
			' ',
			'<!--c-->',
			'<br>',
			'<b/>',
			'<script>1</script>',
			'<![CDATA[x]]>'
		)
	}
);
const RENDER = fc.array(PIECE, { maxLength: 40 }).map((p) => p.join(''));

test('with no og marks to stand anything in, the render check’s settle walk gives the answer its plain walk gives, reason and all', () => {
	fuzz(
		RENDER,
		(html) => {
			const plain = plain_failure(html, false);
			if (plain === RESTRUCTURES) return;
			expect(settled_failure(html, false), html).toEqual(plain);
		},
		{ runs: 3000 }
	);
});
