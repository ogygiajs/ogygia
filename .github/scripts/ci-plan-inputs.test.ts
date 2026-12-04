import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	browser_packages,
	cheap_plan,
	formal_rig_job,
	format_lint_inputs,
	to_run,
	turbo_scope
} from './ci-plan-inputs.ts';

test('every package with a browser project runs in the browser jobs, a new one included', () => {
	const root = mkdtempSync(join(tmpdir(), 'browser-packages-'));
	const pkg = (dir: string, vitest?: string) => {
		mkdirSync(join(root, 'packages', dir), { recursive: true });
		if (vitest) writeFileSync(join(root, 'packages', dir, 'vitest.config.ts'), vitest);
	};
	pkg('core', 'const browsers = await browser_runs();');
	pkg('rewrite', 'const browsers = await browser_runs();');
	pkg('cli', "test: { environment: 'node' }");
	pkg('ogygia');
	assert.deepEqual(browser_packages(root), ['core', 'rewrite']);
	assert.ok(browser_packages().includes('rewrite'));
});

const TREE = [
	'100644 blob aaa\t.oxlintrc.json',
	'040000 tree bbb\t.changeset',
	'040000 tree ccc\tapps',
	'040000 tree ddd\tinternal',
	'040000 tree eee\tpackages',
	'100644 blob fff\tpackage.json'
];

test('format and lint are remembered under every input they read, internal/ included (#1531)', () => {
	assert.deepEqual(format_lint_inputs(TREE), [
		'100644 blob aaa\t.oxlintrc.json',
		'040000 tree ddd\tinternal',
		'100644 blob fff\tpackage.json'
	]);
});

test('a change only under internal/ changes what format and lint were remembered under (#1531)', () => {
	const after = TREE.map((l) => l.replace('ddd\tinternal', 'ddd2\tinternal'));
	assert.notDeepEqual(format_lint_inputs(after), format_lint_inputs(TREE));
});

test('a PR of only Markdown, changesets or other workflows still runs format and lint (#1531)', () => {
	assert.equal(cheap_plan(['README.md', '.changeset/x.md', '.github/workflows/dst.yml']), 'check');
	assert.equal(cheap_plan(['internal/sim/src/gen.ts']), 'affected');
	assert.equal(cheap_plan(['README.md', 'packages/core/src/x.ts']), 'affected');
});

test('a PR that changes only the CI graph (its workflows or scripts) plans every job, cache hits included (#1926)', () => {
	for (const f of [
		'.github/workflows/e2e.yml',
		'.github/workflows/e2e-slice.yml',
		'.github/scripts/ci-plan.ts',
		'.github/scripts/built-no-eval.ts',
		'turbo.json'
	])
		assert.equal(cheap_plan([f]), 'everything', f);
	assert.equal(cheap_plan(['.github/workflows/e2e.yml', 'README.md']), 'everything');
	assert.equal(cheap_plan(['.github/workflows/e2e.yml', 'packages/core/src/x.ts']), 'everything');
	const tasks = [
		{ taskId: 'a#e2e', status: 'HIT' },
		{ taskId: 'b#e2e', status: 'MISS' }
	];
	assert.deepEqual(to_run(tasks, 'everything'), tasks);
	assert.deepEqual(to_run(tasks, 'affected'), [tasks[1]]);
	assert.deepEqual(turbo_scope('everything'), []);
	assert.deepEqual(turbo_scope('affected'), ['--affected']);
});

test('the formal rig job runs nightly and when the formal area or a rig changes, not for the runtime alone', () => {
	for (const f of [
		'internal/formal/designs/RegionWake.tla',
		'internal/formal/src/rigs.ts',
		'packages/core/test/browser/formal-rig.ts',
		'packages/core/test/browser/formal-region-wake-apart.test.ts',
		'packages/core/test/browser/formal-region-wake-forks.test.ts',
		'packages/core/test/browser/fixtures/rig-hooks.ts',
		'packages/core/test/browser/fixtures/RigProbe.svelte',
		'packages/core/test/browser/setup.ts',
		'packages/core/vitest.config.ts'
	])
		assert.equal(formal_rig_job('pull_request', 'affected', [f]), true, f);
	for (const f of [
		'packages/core/src/runtime/core.ts',
		'packages/core/src/runtime/hydrate-core.ts',
		'packages/core/src/server/render.ts',
		'packages/core/test/browser/x.test.ts'
	])
		assert.equal(formal_rig_job('pull_request', 'affected', [f]), false, f);
	assert.equal(
		formal_rig_job('pull_request', 'affected', [
			'packages/core/src/runtime/core.ts',
			'internal/formal/src/run.ts'
		]),
		true
	);
	assert.equal(formal_rig_job('schedule', 'affected', []), true);
	assert.equal(formal_rig_job('push', 'everything', []), true);
	assert.equal(formal_rig_job('push', 'affected', []), false);
});

/** The jobs `job` in e2e.yml waits for (its `needs:` line). */
function needs_of(job: string): string[] {
	const yml = readFileSync(new URL('../workflows/e2e.yml', import.meta.url), 'utf8');
	const at = yml.indexOf(`\n  ${job}:\n`);
	assert.ok(at >= 0, `e2e.yml has a ${job} job`);
	const line = /\n {4}needs: \[([^\]]*)\]/.exec(yml.slice(at));
	assert.ok(line, `${job} says what it waits for`);
	return line[1].split(',').map((s) => s.trim());
}

test('the formal rig waits for check, so check takes the runners first, and ci ok waits for the formal rig', () => {
	assert.ok(needs_of('formal-rig').includes('check'));
	assert.ok(needs_of('ci-ok').includes('formal-rig'));
});
