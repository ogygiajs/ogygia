import assert from 'node:assert/strict';
import { test } from 'node:test';
import { is_batched, is_stacked, runs } from './ci-stack.ts';

test('a PR into main, latest or an lts line is not stacked; a PR into another PR branch is', () => {
	assert.equal(is_stacked('main'), false);
	assert.equal(is_stacked('latest'), false);
	assert.equal(is_stacked('lts-0.12'), false);
	assert.equal(is_stacked('feat/clock-core'), true);
});

test('an unlabelled PR runs no preview, no Heisenbench and no coverage: no label is earned', () => {
	for (const set of ['bench', 'preview', 'coverage']) assert.equal(runs(set, []), false);
	assert.equal(runs('bench', ['0.18']), false);
});

test('each hand-added label turns on its own set, and ci:bench publishes the preview it measures', () => {
	assert.equal(runs('bench', ['ci:bench']), true);
	assert.equal(runs('preview', ['ci:bench']), true);
	assert.equal(runs('coverage', ['ci:bench']), false);
	assert.equal(runs('preview', ['ci:preview']), true);
	assert.equal(runs('bench', ['ci:preview']), false);
	assert.equal(runs('coverage', ['ci:coverage']), true);
	assert.equal(runs('preview', ['ci:coverage']), false);
	for (const set of ['bench', 'preview', 'coverage']) assert.equal(runs(set, ['ci:full']), true);
});

test('a batched PR runs no opt-in set, not even with ci:full: its batch runs them', () => {
	assert.equal(is_batched(['batched']), true);
	assert.equal(is_batched(['ci:bench']), false);
	assert.equal(runs('bench', ['batched', 'ci:bench']), false);
	assert.equal(runs('bench', ['batched', 'ci:full']), false);
	assert.equal(runs('preview', ['batched', 'ci:preview']), false);
});

test('a set no label names is refused out loud, never read as off', () => {
	assert.throws(() => runs('benches', ['ci:bench']), /no opt-in set named "benches"/);
});
