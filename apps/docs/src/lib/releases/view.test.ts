import assert from 'node:assert/strict';
import { test } from 'node:test';
import { starts_open } from './view.ts';

const opens = (count: number) => Array.from({ length: count }, (_, i) => starts_open(i, count));

test('a list of six versions or fewer starts all open', () => {
	assert.deepEqual(opens(0), []);
	assert.deepEqual(opens(1), [true]);
	assert.deepEqual(opens(6), [true, true, true, true, true, true]);
});

test('a list of seven versions or more starts with the newest three open, the rest folded', () => {
	assert.deepEqual(opens(7), [true, true, true, false, false, false, false]);
	assert.deepEqual(opens(62).filter(Boolean).length, 3);
});
