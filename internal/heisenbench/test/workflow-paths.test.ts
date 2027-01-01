import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { REPO_ROOT } from '../src/heisenbench.ts';
import { gate_closure, module_graph, tracked_files, workspace_units } from '../src/scope.ts';

const WORKFLOW = readFileSync(join(REPO_ROOT, '.github/workflows/heisenbench.yml'), 'utf8');

/** The `paths` globs of one trigger of the workflow, or null when it has none. */
function paths_of(trigger: string, workflow = WORKFLOW): string[] | null {
	const on = workflow.slice(workflow.indexOf('\non:\n'));
	const at = on.indexOf(`\n  ${trigger}:\n`);
	assert.notEqual(at, -1, `the workflow has no ${trigger} trigger`);
	const block = on
		.slice(at + 1)
		.split('\n')
		.slice(1);
	const end = block.findIndex((line) => /^ {0,2}\S/.test(line));
	const lines = block.slice(0, end === -1 ? undefined : end);
	const start = lines.findIndex((line) => /^ {4}paths:$/.test(line));
	if (start === -1) return null;
	const globs: string[] = [];
	for (const line of lines.slice(start + 1)) {
		const m = /^ {6}- '([^']+)'$/.exec(line);
		if (!m) break;
		globs.push(m[1]!);
	}
	return globs;
}

test("a pull request that changes any file the gate's own run loads triggers the gate", () => {
	const globs = paths_of('pull_request');
	assert.ok(globs && globs.length > 0);
	const graph = module_graph(tracked_files(REPO_ROOT), workspace_units(REPO_ROOT));
	const missed = [...gate_closure(graph)]
		.filter((f) => !globs.some((g) => matchesGlob(f, g)))
		.sort();
	assert.deepEqual(missed, []);
});

/** Whether a push to main runs the workflow whatever the push changes: no filter on its files. */
function every_push(workflow = WORKFLOW): boolean {
	return paths_of('push', workflow) === null;
}

test('every push to main runs the full gate, whatever it changes', () => {
	assert.ok(every_push());
});

test('the trigger reader sees a paths list written on one line, and a push filtered by paths-ignore (#2668)', () => {
	const workflow = (pr: string, push: string) =>
		`name: x\non:\n  pull_request:\n${pr}\n  push:\n    branches: [main]\n${push}\njobs: {}\n`;
	assert.deepEqual(paths_of('pull_request', workflow("    paths: ['a/**', 'b/**']", '')), [
		'a/**',
		'b/**'
	]);
	assert.ok(!every_push(workflow('', "    paths: ['a/**']")));
	assert.ok(!every_push(workflow('', "    paths-ignore:\n      - 'docs/**'")));
	assert.ok(every_push(workflow('', '')));
});

test("the gate's own tests stay out of what its run loads, so a change to a test alone is judged as a test (#2668)", () => {
	const graph = module_graph(tracked_files(REPO_ROOT), workspace_units(REPO_ROOT));
	assert.deepEqual(
		[...gate_closure(graph)].filter((f) => f.startsWith('internal/heisenbench/test/')),
		[]
	);
});
