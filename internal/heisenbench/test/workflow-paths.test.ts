import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { parse } from 'yaml';
import { REPO_ROOT } from '../src/heisenbench.ts';
import {
	bench_roots,
	gate_closure,
	module_graph,
	reach,
	test_roots,
	tracked_files,
	workspace_units
} from '../src/scope.ts';

const WORKFLOW = readFileSync(join(REPO_ROOT, '.github/workflows/heisenbench.yml'), 'utf8');

type Trigger = { paths?: string[]; 'paths-ignore'?: string[]; 'branches-ignore'?: string[] };

/** One trigger of the workflow, as YAML reads it (a list on one line or one item a line). */
function trigger_of(trigger: string, workflow: string): Trigger {
	const on = (parse(workflow) as { on: Record<string, Trigger | null> }).on;
	assert.ok(trigger in on, `the workflow has no ${trigger} trigger`);
	return on[trigger] ?? {};
}

/** The `paths` globs of one trigger of the workflow, or null when it has none. */
function paths_of(trigger: string, workflow = WORKFLOW): string[] | null {
	return trigger_of(trigger, workflow).paths ?? null;
}

/** Whether a push to main runs the workflow whatever the push changes: no filter on its files. */
function every_push(workflow = WORKFLOW): boolean {
	const push = trigger_of('push', workflow);
	return push.paths === undefined && push['paths-ignore'] === undefined;
}

test('a pull request that changes any file the gate, a bench or a test run loads triggers the gate', () => {
	const globs = paths_of('pull_request');
	assert.ok(globs && globs.length > 0);
	const graph = module_graph(tracked_files(REPO_ROOT), workspace_units(REPO_ROOT));
	const testRoots = test_roots(graph).flatMap((t) => t.roots);
	const loaded = new Set([
		...gate_closure(graph),
		...reach(bench_roots(graph), graph).run,
		...reach(testRoots, graph).run
	]);
	const missed = [...loaded].filter((f) => !globs.some((g) => matchesGlob(f, g))).sort();
	assert.deepEqual(missed, []);
});

test('every push to main runs the full gate, whatever it changes', () => {
	assert.ok(every_push());
});

test('the trigger reader sees a paths list written on one line, and a push filtered by paths-ignore (#2668)', () => {
	const workflow = (pr: string[], push: string[]) =>
		[
			'name: x',
			'on:',
			'  pull_request:',
			...pr,
			'  push:',
			'    branches: [main]',
			...push,
			'jobs: {}'
		].join('\n');
	assert.deepEqual(paths_of('pull_request', workflow(["    paths: ['a/**', 'b/**']"], [])), [
		'a/**',
		'b/**'
	]);
	assert.ok(!every_push(workflow([], ["    paths: ['a/**']"])));
	assert.ok(!every_push(workflow([], ['    paths-ignore:', "      - 'docs/**'"])));
	assert.ok(every_push(workflow([], [])));
});

test("the gate's own tests stay out of what its run loads, so a change to a test alone is judged as a test (#2668)", () => {
	const graph = module_graph(tracked_files(REPO_ROOT), workspace_units(REPO_ROOT));
	assert.deepEqual(
		[...gate_closure(graph)].filter((f) => f.startsWith('internal/heisenbench/test/')),
		[]
	);
});
