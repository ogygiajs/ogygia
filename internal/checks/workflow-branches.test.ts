import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKFLOWS = path.join(ROOT, '.github/workflows');
const PREVIEW_BRANCH = 'docs-preview/2653-77a8fda';

/** Each workflow's text, by file name. */
const workflows = readdirSync(WORKFLOWS)
	.filter((f) => /\.ya?ml$/.test(f))
	.map((f) => ({ file: f, text: readFileSync(path.join(WORKFLOWS, f), 'utf8') }));

/** The lines of a workflow's `on:` block (two-space keys and what they hold). */
function on_block(text: string): string[] {
	const lines = text.split('\n');
	const start = lines.findIndex((l) => /^on:\s*$/.test(l));
	if (start === -1) return [];
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((l) => /^\S/.test(l));
	return rest.slice(0, end === -1 ? undefined : end);
}

/** The items of a list key (`branches`, `branches-ignore`) inside one trigger's lines. */
function list(lines: readonly string[], key: string): string[] | null {
	const at = lines.findIndex((l) => new RegExp(`^ {4}${key}:`).test(l));
	if (at === -1) return null;
	const inline = /:\s*\[(.*)\]\s*$/.exec(lines[at]!);
	if (inline)
		return inline[1]!
			.split(',')
			.map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
			.filter(Boolean);
	const out: string[] = [];
	for (const l of lines.slice(at + 1)) {
		const m = /^ {6}- ['"]?([^'"]+?)['"]?\s*$/.exec(l);
		if (!m) break;
		out.push(m[1]!);
	}
	return out;
}

/** Whether a push to `branch` starts the workflow (GitHub's branch filters). */
function runs_on_push(text: string, branch: string): boolean {
	if (/^on:\s*(\[[^\]]*\bpush\b|push\s*$)/m.test(text)) return true;
	const on = on_block(text);
	const at = on.findIndex((l) => /^ {2}push:/.test(l));
	if (at === -1) return false;
	const rest = on.slice(at + 1);
	const end = rest.findIndex((l) => /^ {2}\S/.test(l));
	const push = rest.slice(0, end === -1 ? undefined : end);
	const only = list(push, 'branches');
	if (only) return only.some((g) => path.matchesGlob(branch, g));
	const ignored = list(push, 'branches-ignore');
	if (ignored) return !ignored.some((g) => path.matchesGlob(branch, g));
	return true;
}

test('no workflow runs on a push to a docs preview branch', () => {
	const running = workflows.filter((w) => runs_on_push(w.text, PREVIEW_BRANCH)).map((w) => w.file);
	assert.deepEqual(running, []);
});

test('the branch filter reads both list forms and both filters', () => {
	const make = (push: string) => dedent`
		name: x
		on:
		  push:
		${push}
		jobs: {}
	`;
	assert.equal(runs_on_push(make('    branches: [main]'), PREVIEW_BRANCH), false);
	assert.equal(runs_on_push(make("    branches: ['docs-preview/**']"), PREVIEW_BRANCH), true);
	assert.equal(
		runs_on_push(make("    branches-ignore: ['docs-preview/**']"), PREVIEW_BRANCH),
		false
	);
	assert.equal(runs_on_push(make('    paths: [x]'), PREVIEW_BRANCH), true);
	assert.equal(runs_on_push('name: x\non: [push, pull_request]', PREVIEW_BRANCH), true);
	assert.equal(
		runs_on_push(
			dedent`
				name: x
				on:
				  pull_request:
			`,
			PREVIEW_BRANCH
		),
		false
	);
	assert.equal(
		runs_on_push(
			dedent`
				name: x
				on:
				  push:
				    branches:
				      - 'docs-preview/**'
			`,
			PREVIEW_BRANCH
		),
		true
	);
});

test('the docs preview workflow grants write access to its jobs only, and never to a fork', () => {
	const text = workflows.find((w) => w.file === 'docs-preview.yml')!.text;
	assert.match(text, /^permissions: \{\}$/m);
	const jobs = text.slice(text.indexOf('\njobs:\n'));
	for (const job of ['preview', 'remove']) {
		const at = jobs.indexOf(`\n  ${job}:\n`);
		assert.notEqual(at, -1, job);
		const body = jobs.slice(at, jobs.indexOf('\n    steps:', at));
		assert.match(body, /head\.repo\.full_name == github\.repository/, job);
		assert.match(body, /contents: write/, job);
		assert.match(body, /pull-requests: write/, job);
	}
});
