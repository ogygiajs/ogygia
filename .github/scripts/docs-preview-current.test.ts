import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { stale_because, type PullRequest } from './docs-preview-current.ts';

const SCRIPT = new URL('./docs-preview-current.ts', import.meta.url).pathname;
const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
	state: 'open',
	head: { sha: 'aaa' },
	labels: [{ name: '0.19' }, { name: 'docs-preview' }],
	...over
});

test("an open, labelled PR whose head is the run's commit gets a preview", () => {
	assert.equal(stale_because(pr(), 'aaa'), null);
});

test('a re-run after a newer push pushes nothing', () => {
	assert.match(stale_because(pr({ head: { sha: 'bbb' } }), 'aaa')!, /no longer the PR's head/);
});

test('a re-run after the label came off pushes nothing, so no branch outlives the removal', () => {
	assert.match(stale_because(pr({ labels: [{ name: '0.19' }] }), 'aaa')!, /no longer carries/);
});

test('a re-run after the PR closed pushes nothing', () => {
	assert.match(stale_because(pr({ state: 'closed' }), 'aaa')!, /closed/);
});

test('the step reads the PR from stdin and prints its answer', () => {
	const run = (sha: string) =>
		spawnSync(process.execPath, [SCRIPT], {
			input: JSON.stringify(pr()),
			env: { ...process.env, HEAD_SHA: sha },
			encoding: 'utf8'
		});
	assert.equal(run('aaa').stdout.trim(), 'current');
	assert.match(run('bbb').stdout.trim(), /^stale: /);
});
