import { describe, expect, it } from 'vitest';
import { matcher, scan, scan_state } from '../src/scan.ts';

const X = matcher('x-');

function names(chunks: readonly string[]): string[][] {
	const state = scan_state(true);
	return chunks.map((c) =>
		scan(c, X, state, false, true).spans.map((s) => c.slice(s.start, s.end))
	);
}

describe('a comment a chunk leaves open', () => {
	it('hides the tags after it, in that chunk and the next, until it closes', () => {
		expect(names(['<p><!-- <x-a>a</x-a>', ' <x-b>b</x-b> --><x-c>c</x-c>'])).toEqual([
			[],
			['<x-c>c</x-c>']
		]);
	});

	it('hides them to the end of the response when it never closes', () => {
		expect(names(['<p><!-- <x-a>a</x-a>', ' <x-b>b</x-b>', '<x-c>c</x-c>'])).toEqual([[], [], []]);
	});

	it('is open when its `--` and `>` come in two chunks', () => {
		expect(names(['<p><!-- a --', '><x-c>c</x-c>'])).toEqual([[], ['<x-c>c</x-c>']]);
	});

	it('leaves the chunk unsafe for a script', () => {
		const state = scan_state(true);
		expect(scan('<p>a</p><!-- open', X, state, false, true).safe).toBe(false);
		expect(scan(' still -->', X, state, false, true).safe).toBe(true);
	});
});

it('a comment, a bogus comment, an SVG CDATA section or a short opener cut across chunks anywhere before an element ends where the browser ends it: the element after it is found as in one chunk (#2422)', () => {
	const found = (chunks: readonly string[]) => {
		const state = scan_state(true);
		return chunks
			.flatMap((c) =>
				scan(c, matcher('x-'), state, false).spans.map((s) => c.slice(s.start, s.end))
			)
			.join('');
	};
	for (const html of [
		'<p><!--a>b--><x-a>1</x-a>',
		'<p><!x a>b<x-a>2</x-a>',
		'<p></ a>b<x-a>3</x-a>',
		'<p><?a>b<x-a>4</x-a>',
		'<p><!--abcdefg--!><x-a>5</x-a>',
		'<p><!-x>b<x-a>6</x-a>',
		'<svg><![CDATA[a>b</svg><x-a>no</x-a>]]></svg><x-a>7</x-a>'
	]) {
		const end = html.indexOf('<x-a');
		for (let a = 1; a < end; a++)
			for (let b = a + 1; b <= end; b++) {
				const chunks = [html.slice(0, a), html.slice(a, b), html.slice(b)];
				expect(found(chunks), JSON.stringify(chunks)).toBe(found([html]));
			}
	}
});
