import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	judge,
	plan,
	read_report,
	runs_for,
	walks_a_design,
	WALKS_A_DESIGN
} from './stable-tests.ts';

const CONFIGS = new Set(['packages/core', 'packages/machine', 'internal/sim']);

test('changed unit test files are grouped under the folder whose vitest config runs them', () => {
	const groups = plan(
		[
			'packages/core/test/a.test.ts',
			'packages/core/test/browser/b.test.ts',
			'packages/machine/test/c.test.ts',
			'internal/sim/test/d.node.test.ts'
		],
		(dir) => CONFIGS.has(dir)
	);
	assert.deepEqual(Object.fromEntries(groups), {
		'packages/core': ['test/a.test.ts', 'test/browser/b.test.ts'],
		'packages/machine': ['test/c.test.ts'],
		'internal/sim': ['test/d.node.test.ts']
	});
});

test('source, Playwright specs, fixtures and tests no vitest config runs are left out', () => {
	const groups = plan(
		[
			'packages/core/src/a.ts',
			'apps/palaestra/e2e/x.spec.ts',
			'packages/core/test/fixtures/f.test.ts',
			'internal/lint/rule.test.ts'
		],
		(dir) => CONFIGS.has(dir)
	);
	assert.equal(groups.size, 0);
});

test('a large change runs each file fewer times, so the gate stays minutes long', () => {
	assert.equal(runs_for(5, 3), 3);
	assert.equal(runs_for(12, 3), 2);
	assert.equal(runs_for(15, 3), 1);
	assert.equal(runs_for(100, 3), 1);
});

test('a test that fails some runs is flaky, one that fails every run is failing, a passing one is not named', () => {
	const runs = [
		new Map([
			['a', true],
			['b', false],
			['c', false]
		]),
		new Map([
			['a', true],
			['b', true],
			['c', false]
		])
	];
	assert.deepEqual(judge(runs), [
		{ test: 'b', failed: 1, runs: 2 },
		{ test: 'c', failed: 2, runs: 2 }
	]);
});

test("vitest's JSON report reads as test → passed, skips left out, a file that never loaded counted as failed", () => {
	const report = read_report(
		JSON.stringify({
			testResults: [
				{
					name: '/x/packages/core/test/a.test.ts',
					status: 'failed',
					assertionResults: [
						{ fullName: 'one', status: 'passed' },
						{ fullName: 'two', status: 'failed' },
						{ fullName: 'three', status: 'skipped' }
					]
				},
				{ name: '/x/packages/core/test/b.test.ts', status: 'failed', assertionResults: [] }
			]
		})
	);
	assert.deepEqual(Object.fromEntries(report), {
		'a.test.ts › one': true,
		'a.test.ts › two': false,
		'b.test.ts (did not load)': false
	});
});

test('a test file that walks a design is not repeated, its neighbours still are', () => {
	const rigs = [
		'const plan = await commands.formal_rig(NAME);',
		'const plans = await commands.formal_rig_clean(NAME, bugs);',
		'const plan = rig_plan(NAME) as unknown as Plan;'
	];
	for (const text of rigs) assert.ok(WALKS_A_DESIGN.test(text), text);
	for (const text of [
		"it('a rig plan is drawn', () => {})",
		"import { rig_plan } from '../src/rigs.ts';"
	])
		assert.ok(!WALKS_A_DESIGN.test(text), text);
	const walks = new Set(['packages/core/test/browser/formal-region-wake.test.ts']);
	const groups = plan(
		['packages/core/test/browser/formal-region-wake.test.ts', 'packages/core/test/a.test.ts'],
		(dir) => CONFIGS.has(dir),
		(file) => walks.has(file)
	);
	assert.deepEqual(Object.fromEntries(groups), { 'packages/core': ['test/a.test.ts'] });
});

test('a rig file that races a timer of its own is still repeated', () => {
	const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
	assert.ok(walks_a_design(read('packages/core/test/browser/formal-region-wake.test.ts')));
	assert.ok(!walks_a_design(read('packages/core/test/browser/formal-rig-slow-download.test.ts')));
});
