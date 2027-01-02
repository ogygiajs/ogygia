// The changeset length check (./changeset-length.ts): one plain sentence of at most 40 words.
// Run by plain node: `node --test internal/checks/changeset-length.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import { changeset_problems, measure } from './changeset-length.ts';

const file = (body: string): string => dedent`
	---
	'@ogygia/core': patch
	---

	${body}
`;

test('a short changeset of one sentence passes', () => {
	assert.deepEqual(measure(file('A region that fails to hydrate now says why with a code.')), {
		sentences: 1,
		words: 12
	});
});

test('a changeset of two sentences fails, and its sentences are counted', () => {
	const text = file('A region now says why it failed. Its fallback stays in place.');
	assert.equal(measure(text).sentences, 2);
});

test('a changeset of more than 40 words fails, and its words are counted', () => {
	const long = `${Array.from({ length: 41 }, () => 'word').join(' ')}.`;
	assert.equal(measure(file(long)).words, 41);
});

test('dots inside code, versions and abbreviations do not end a sentence', () => {
	const text = file(
		'`import.meta.og.store` in Svelte 5.2.1 now reads the same value, e.g. on a page `a.b()` loads.'
	);
	assert.equal(measure(text).sentences, 1);
});

test('CRLF headers are stripped like LF ones, so their words are not counted', () => {
	const lf = file('A short and plain change.');
	const crlf = lf.replace(/\n/g, '\r\n');
	assert.deepEqual(measure(crlf), { sentences: 1, words: 5 });
});

test('a fenced code block is not read as prose: its lines add no sentences or words', () => {
	const text = file(dedent`
		A change that keeps its length.

		\`\`\`ts
		const first = 1. Then second = 2.
		\`\`\`
	`);
	assert.deepEqual(measure(text), { sentences: 1, words: 6 });
});

test('a line that opens with an inline triple-backtick span is prose, not a fence', () => {
	const text = file('```x``` is one change. Then there is another.');
	assert.equal(measure(text).sentences, 2);
});

test('a period before a closing parenthesis ends a sentence when the next one starts with a capital', () => {
	const text = file('The page links to the docs.) Next it opens the editor.');
	assert.equal(measure(text).sentences, 2);
});

test('a capital after e.g. stays in the same sentence', () => {
	const text = file('The page reads the fields, e.g. The title, from frontmatter.');
	assert.equal(measure(text).sentences, 1);
});

test('a list of points is several sentences, one per item', () => {
	const list = dedent`
		Two fixes:

		- one thing
		- another thing
	`;
	assert.equal(measure(file(list)).sentences, 3);
});

test('each failing file is named with its counts; the README, the config and short files are not', () => {
	const dir = mkdtempSync(join(tmpdir(), 'changeset-length-'));
	try {
		const readme = dedent`
			# Changesets

			Many sentences here. And more. And more.
		`;
		writeFileSync(join(dir, 'README.md'), readme);
		writeFileSync(join(dir, 'config.json'), '{}\n');
		writeFileSync(join(dir, 'short.md'), file('A short and plain change.'));
		writeFileSync(join(dir, 'long.md'), file('One change. Then another change.'));
		const words = `${Array.from({ length: 45 }, () => 'word').join(' ')}.`;
		writeFileSync(join(dir, 'wordy.md'), file(words));
		assert.deepEqual(changeset_problems(dir), [
			'long.md: 2 sentences, 5 words (at most 1 sentence and 40 words)',
			'wordy.md: 1 sentence, 45 words (at most 1 sentence and 40 words)'
		]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
