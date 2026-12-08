import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint_base } from './lint-base.ts';

const SHA = 'a'.repeat(40);

test("a pull request is judged against its merge commit's first parent, the base branch's tip", () => {
	assert.equal(lint_base('pull_request', ''), 'HEAD^1');
});

test('a push to main is judged against everything it pushed: the tip before it, not only its last commit', () => {
	assert.equal(lint_base('push', SHA), SHA);
});

test("a branch's first push (before is all zeros) falls back to its last commit's parent", () => {
	assert.equal(lint_base('push', '0'.repeat(40)), 'HEAD^1');
});

test('a manual or scheduled run is judged against its last commit, like a first push', () => {
	assert.equal(lint_base('workflow_dispatch', ''), 'HEAD^1');
	assert.equal(lint_base('schedule', ''), 'HEAD^1');
});
