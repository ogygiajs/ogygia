import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import {
	browser_packages,
	cheap_plan,
	e2e_packages,
	E2E_SLICES,
	slice_takes,
	check_root_inputs,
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
	'100644 blob abb\t.oxfmtrc.json',
	'100644 blob acc\tREADME.md',
	'100644 blob add\tLICENSE',
	'040000 tree bbb\t.changeset',
	'040000 tree ccc\tapps',
	'040000 tree ddd\tinternal',
	'040000 tree eee\tpackages',
	'100644 blob fff\tpackage.json'
];

test("check is remembered under the root entries its own steps read, internal/ included (#1531), and never the lint job's", () => {
	assert.deepEqual(check_root_inputs(TREE), [
		'040000 tree ddd\tinternal',
		'100644 blob fff\tpackage.json'
	]);
});

test('a change only under internal/ changes what check was remembered under (#1531)', () => {
	const after = TREE.map((l) => l.replace('ddd\tinternal', 'ddd2\tinternal'));
	assert.notDeepEqual(check_root_inputs(after), check_root_inputs(TREE));
});

test('a change only to the lint or format config, or the root Markdown, leaves check remembered', () => {
	const after = TREE.map((l) => l.replace(/(aaa|abb|acc)\t/, '$1x\t'));
	assert.deepEqual(check_root_inputs(after), check_root_inputs(TREE));
});

test('a PR of only Markdown, changesets or other workflows runs the lint job alone', () => {
	assert.equal(cheap_plan(['README.md', '.changeset/x.md', '.github/workflows/dst.yml']), 'lint');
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

test('the e2e slices run every package with an e2e suite exactly once per engine', () => {
	const packages = e2e_packages();
	assert.ok(packages.includes('palaestra') && packages.includes('@ogygia/image'));
	for (const name of packages) {
		const filters = new Set(
			E2E_SLICES.filter((s) => slice_takes(s.filter, name)).map((s) => s.filter)
		);
		assert.equal(filters.size, 1, `${name} is run by ${filters.size} slice filters`);
	}
});

test('a new package with an e2e suite lands in the rest; one a slice names runs only there', () => {
	const root = mkdtempSync(join(tmpdir(), 'e2e-packages-'));
	writeFileSync(
		join(root, 'pnpm-workspace.yaml'),
		dedent`
			packages:
			  - 'packages/*'
			  - 'apps/*'
			  - '!apps/lab'
		`
	);
	const pkg = (dir: string, name: string, e2e: boolean) => {
		mkdirSync(join(root, dir), { recursive: true });
		writeFileSync(
			join(root, dir, 'package.json'),
			JSON.stringify({ name, scripts: e2e ? { e2e: 'playwright test' } : {} })
		);
	};
	pkg('packages/fresh', '@ogygia/fresh', true);
	pkg('packages/quiet', '@ogygia/quiet', false);
	pkg('apps/docs', 'docs', true);
	pkg('apps/lab', 'lab', true);
	assert.deepEqual(e2e_packages(root), ['@ogygia/fresh', 'docs']);
	const by = (name: string) => [
		...new Set(E2E_SLICES.filter((s) => slice_takes(s.filter, name)).map((s) => s.id))
	];
	assert.deepEqual(by('@ogygia/fresh'), ['rest']);
	assert.deepEqual(by('docs'), ['docs']);
	assert.equal(slice_takes('--filter=!a --filter=!b', 'c'), true);
	assert.equal(slice_takes('--filter=!a --filter=!b', 'a'), false);
	assert.equal(slice_takes('--filter=a', 'b'), false);
});

test('a version PR is planned like any PR: its new versions can expire a tombstone (0.19.0)', () => {
	const run = spawnSync(process.execPath, [fileURLToPath(new URL('ci-plan.ts', import.meta.url))], {
		encoding: 'utf8',
		env: {
			PATH: process.env.PATH,
			EVENT: 'pull_request',
			BASE_SHA: 'HEAD',
			HEAD_REF: 'changeset-release/main'
		}
	});
	assert.equal(run.status, 0, run.stderr);
	assert.doesNotMatch(run.stdout, /version PR/);
	assert.match(run.stdout, /the lint job checks them/);
	const bump = ['packages/ogygia/package.json', 'packages/ogygia/CHANGELOG.md', '.changeset/x.md'];
	assert.equal(cheap_plan(bump), 'affected');
});
