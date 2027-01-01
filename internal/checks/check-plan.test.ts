import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { check_args } from '../../.github/scripts/ci-plan-inputs.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const E2E = parse(readFileSync(path.join(ROOT, '.github/workflows/e2e.yml'), 'utf8')) as {
	jobs: Record<string, { steps: { name?: string; run?: string }[] }>;
};

type DryTask = {
	task: string;
	taskId: string;
	command?: string;
	directory: string;
	inputs?: Record<string, string>;
};

/** A turbo dry run's plan. */
function dry_plan(cmd: string, args: string[]): { tasks?: DryTask[] } {
	return JSON.parse(execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }));
}

/** The `check` task ids of a turbo dry run. */
function check_tasks(cmd: string, args: string[]): string[] {
	const plan = dry_plan(cmd, args);
	return (plan.tasks ?? [])
		.filter((t) => t.task === 'check' && t.command !== '<NONEXISTENT>')
		.map((t) => t.taskId)
		.sort();
}

/** A step's command with the flags that only change how it runs (not what) taken out. */
function what_runs(run: string): string[] {
	const line = run.split('\n')[0]!.split('>')[0]!.trim();
	return line
		.split(/\s+/)
		.filter((w) => w !== '--silent' && w !== '--dry=json' && !w.startsWith('--concurrency='));
}

test("the check job's Plan and Type-check steps run the very same command, so a filter added to one fails here", () => {
	const steps = E2E.jobs.check!.steps;
	const plan = steps.find((s) => s.name === 'Plan')?.run ?? '';
	const runs = steps.find((s) => s.name?.startsWith('Type-check (build:lib'))?.run ?? '';
	assert.deepEqual(what_runs(plan), what_runs(runs));
	assert.deepEqual(what_runs(runs), ['pnpm', 'run', 'check']);
});

test('the root check script takes --dry=json and its plan parses, with every internal package it checks', () => {
	const tasks = check_tasks('pnpm', ['--silent', 'run', 'check', '--dry=json']);
	assert.ok(tasks.length > 0);
	assert.ok(tasks.includes('ogygia-internal-macros#check'), tasks.join(', '));
});

test("ci-plan's check tasks are exactly the root check script's, so a PR touching only internal/macros still plans check", () => {
	assert.deepEqual(
		check_tasks('pnpm', ['exec', 'turbo', 'run', 'check', ...check_args(), '--dry=json']),
		check_tasks('pnpm', ['--silent', 'run', 'check', '--dry=json'])
	);
});

test('the bench type check is no turbo task: a plain turbo run check would cache it on the bench package alone and replay a stale pass', () => {
	const all = check_tasks('pnpm', ['exec', 'turbo', 'run', 'check', '--dry=json']);
	assert.deepEqual(
		all.filter((t) => t.startsWith('ogygia-internal-heisenbench#')),
		[]
	);
});

test("core's check and test hash the flow notes and their drawer, which flow-docs.test.ts reads, so a PR that changes only a note runs it (#2708)", () => {
	const drawer = 'internal/checks/flow-graphs.ts';
	const read = [
		drawer,
		...[...readFileSync(path.join(ROOT, drawer), 'utf8').matchAll(/note: '([^']+)'/g)].map(
			(m) => m[1]!
		)
	];
	assert.ok(read.length > 1, 'flow-graphs.ts names its notes');
	const plan = dry_plan('pnpm', [
		'exec',
		'turbo',
		'run',
		'check',
		'test',
		'--filter=@ogygia/core',
		'--dry=json'
	]);
	for (const id of ['@ogygia/core#check', '@ogygia/core#test']) {
		const task = plan.tasks!.find((t) => t.taskId === id)!;
		const inputs = new Set(
			Object.keys(task.inputs ?? {}).map((f) => path.normalize(path.join(task.directory, f)))
		);
		assert.deepEqual(
			read.filter((f) => !inputs.has(f)),
			[],
			`${id} does not hash what flow-docs.test.ts reads`
		);
	}
});
