import assert from 'node:assert/strict';
import { test } from 'node:test';
import { short_summary, title_size } from './fit.ts';

test('a short title is drawn at the largest size', () => {
	assert.equal(title_size('Images'), 132);
});

test('a longer title shrinks, and the longest stop at the size that wraps', () => {
	const sizes = ['Client islands', 'Migrating from Astro', '@ogygia/devtools/profiler/storage'].map(
		title_size
	);
	assert.deepEqual(
		sizes,
		[...sizes].sort((a, b) => b - a)
	);
	assert.equal(title_size('@ogygia/devtools/profiler/storage/postgres'), 64);
});

test('a summary shows its first sentence', () => {
	assert.equal(short_summary('Mark an import. Then the rest follows.'), 'Mark an import.');
});

test('a first sentence past three lines is cut at a word, with an ellipsis', () => {
	const long = `${'word '.repeat(60).trim()}.`;
	const cut = short_summary(long);
	assert.ok(cut.length <= 150);
	assert.ok(cut.endsWith('word…'));
});

test('a cut summary stays the same when cut again, so a page and its prewarm name one card', () => {
	const long = `How each part maps, ${'from this to that, '.repeat(12)}and the rest.`;
	assert.equal(short_summary(short_summary(long)), short_summary(long));
});
