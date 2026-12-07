import { expect, test } from 'vitest';
import { fc, fuzz } from '@ogygia/config/html-fuzz';
import { plain_failure, settled_failure } from '../src/reversible.ts';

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

const verdict = (r: { contested: boolean } | null): string =>
	r === null ? 'ok' : r.contested ? 'contested' : 'fails';

test('with no og marks to stand anything in, the render check’s settle walk reads a render as its plain walk does', () => {
	fuzz(
		RENDER,
		(html) => {
			expect(verdict(settled_failure(html, false)), html).toBe(verdict(plain_failure(html, false)));
		},
		{ runs: 3000 }
	);
});
