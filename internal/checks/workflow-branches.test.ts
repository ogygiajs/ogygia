import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKFLOWS = path.join(ROOT, '.github/workflows');
const PREVIEW_BRANCH = 'docs-preview/2653-77a8fda';

/** Each workflow, parsed, by file name. */
const workflows = readdirSync(WORKFLOWS)
	.filter((f) => /\.ya?ml$/.test(f))
	.map((f) => ({
		file: f,
		doc: parse(readFileSync(path.join(WORKFLOWS, f), 'utf8')) as Record<string, unknown>
	}));

/** A workflow's triggers, each with its settings (`{}` when it has none). */
function triggers(doc: Record<string, unknown>): Map<string, Record<string, unknown>> {
	const on = doc.on;
	if (typeof on === 'string') return new Map([[on, {}]]);
	if (Array.isArray(on)) return new Map(on.map((t) => [String(t), {}]));
	if (on && typeof on === 'object')
		return new Map(Object.entries(on).map(([k, v]) => [k, (v ?? {}) as Record<string, unknown>]));
	throw new Error(`a workflow with no readable \`on\`: ${JSON.stringify(on)}`);
}

/** A branch filter's patterns: one string or a list of them. */
function patterns(value: unknown): string[] {
	if (typeof value === 'string') return [value];
	if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return value;
	throw new Error(
		`a branch filter that is not a string or a list of them: ${JSON.stringify(value)}`
	);
}

/** Whether creating or pushing `branch` starts the workflow (GitHub's branch filters). */
function runs_on_branch(doc: Record<string, unknown>, branch: string): boolean {
	const on = triggers(doc);
	if (on.has('create')) return true;
	const push = on.get('push');
	if (!push) return false;
	if (push.branches !== undefined)
		return patterns(push.branches).some((g) => path.matchesGlob(branch, g));
	if (push['branches-ignore'] !== undefined)
		return !patterns(push['branches-ignore']).some((g) => path.matchesGlob(branch, g));
	return true;
}

test('no workflow runs when a docs preview branch is created or pushed', () => {
	const running = workflows.filter((w) => runs_on_branch(w.doc, PREVIEW_BRANCH)).map((w) => w.file);
	assert.deepEqual(running, []);
});

test('the branch filter reads every form a workflow can write its triggers in', () => {
	const runs = (text: string) =>
		runs_on_branch(parse(text) as Record<string, unknown>, PREVIEW_BRANCH);
	assert.equal(runs('on: push'), true);
	assert.equal(runs('on: [push, pull_request]'), true);
	assert.equal(runs('on: [pull_request]'), false);
	assert.equal(runs('on: create'), true);
	assert.equal(runs("'on': { push: { branches: main } }"), false);
	assert.equal(runs('"on": { push: { branches: "docs-preview/**" } }'), true);
	assert.equal(
		runs(dedent`
			on:
			  push:
			    branches-ignore:
			      - 'docs-preview/**'
		`),
		false
	);
	assert.equal(
		runs(dedent`
			on:
			  push:
			    paths: [x]
		`),
		true
	);
	assert.equal(
		runs(dedent`
			on:
			  pull_request:
			  workflow_dispatch:
		`),
		false
	);
	assert.throws(() => runs('on: { push: { branches: { main: true } } }'), /branch filter/);
	assert.throws(() => runs('on: 5'), /no readable `on`/);
});

test('the docs preview workflow grants write access to its jobs only, never to a fork, and queues only runs that do work', () => {
	const doc = workflows.find((w) => w.file === 'docs-preview.yml')!.doc;
	assert.deepEqual(doc.permissions, {});
	assert.equal(doc.concurrency, undefined);
	const jobs = doc.jobs as Record<string, Record<string, unknown>>;
	for (const name of ['preview', 'remove']) {
		const job = jobs[name]!;
		assert.match(String(job.if), /head\.repo\.full_name == github\.repository/, name);
		assert.deepEqual(job.permissions, { contents: 'write', 'pull-requests': 'write' }, name);
		assert.deepEqual(
			job.concurrency,
			{
				group: 'docs-preview-${{ github.event.pull_request.number }}',
				'cancel-in-progress': false
			},
			name
		);
	}
});

test('no branch but a docs preview branch tracks .cf-preview, which makes Cloudflare build a preview', () => {
	const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
		cwd: ROOT,
		encoding: 'utf8'
	}).trim();
	if (branch.startsWith('docs-preview/')) return;
	const tracked = execFileSync('git', ['ls-files', '--', '.cf-preview'], {
		cwd: ROOT,
		encoding: 'utf8'
	}).trim();
	assert.equal(tracked, '');
});
