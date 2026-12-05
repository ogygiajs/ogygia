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
