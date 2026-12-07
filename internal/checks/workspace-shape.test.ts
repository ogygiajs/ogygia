// The workspace-shape check (./workspace-shape.ts), on made-up workspaces and on this one.
// Run by plain node: `node --test internal/checks/workspace-shape.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check_workspace, disk_workspace, type Member } from './workspace-shape.ts';

const member = (dir: string, json: Member['json']): Member => ({ dir, json });

test('a dependency two members install takes the catalog version in both', () => {
	const problems = check_workspace({
		files: [],
		members: [
			member('packages/a', { name: 'a', dependencies: { walker: '^3.0.0' } }),
			member('apps/b', { name: 'b', devDependencies: { walker: 'catalog:' } }),
			member('apps/c', { name: 'c', dependencies: { lone: '^1.0.0' } })
		]
	});
	assert.deepEqual(problems, [
		'packages/a/package.json: "walker": "^3.0.0" is used by 2 members; take it from the catalog ("catalog:")'
	]);
});

test('members, local folders and peer ranges are not catalog versions', () => {
	const problems = check_workspace({
		files: [],
		members: [
			member('packages/a', {
				name: 'a',
				dependencies: { b: 'workspace:*', fixture: 'file:../deps/x' },
				peerDependencies: { svelte: '^5.0.0' }
			}),
			member('packages/b', {
				name: 'b',
				devDependencies: { fixture: 'file:../deps/x', a: 'workspace:*' },
				peerDependencies: { svelte: '>=5' }
			})
		]
	});
	assert.deepEqual(problems, []);
});

test('a tracked .mjs file fails', () => {
	assert.deepEqual(check_workspace({ files: ['internal/x/run.mjs'], members: [] }), [
		'internal/x/run.mjs: a .mjs file; scripts are .ts, run by plain Node'
	]);
});

test('package code lives in src/, beside test/, e2e/, bench/ and scripts/', () => {
	const problems = check_workspace({
		files: [
			'packages/a/src/index.ts',
			'packages/a/test/a.test.ts',
			'packages/a/e2e/app/src/routes/+page.svelte',
			'packages/a/bench/a.bench.ts',
			'packages/a/scripts/build.ts',
			'packages/a/tsdown.config.ts',
			'packages/a/ambient.d.ts',
			'packages/a/virtual/boot.d.ts',
			'packages/a/README.md',
			'packages/a/lib/helper.ts',
			'packages/a/index.js'
		],
		members: []
	});
	assert.deepEqual(problems, [
		'packages/a/lib/helper.ts: package code outside src/ (or test/, e2e/, bench/, scripts/)',
		'packages/a/index.js: package code outside src/ (or test/, e2e/, bench/, scripts/)'
	]);
});

test('a dependency cycle between packages fails once; a devDependency back-edge does not', () => {
	const problems = check_workspace({
		files: [],
		members: [
			member('packages/a', { name: 'a', dependencies: { b: 'workspace:*' } }),
			member('packages/b', { name: 'b', peerDependencies: { c: 'workspace:*' } }),
			member('packages/c', { name: 'c', dependencies: { a: 'workspace:*' } }),
			member('packages/d', { name: 'd', dependencies: { a: 'workspace:*' } }),
			member('packages/e', { name: 'e', dependencies: { f: 'workspace:*' } }),
			member('packages/f', { name: 'f', devDependencies: { e: 'workspace:*' } })
		]
	});
	assert.deepEqual(problems, ['a dependency cycle between packages: a → b → c → a']);
});

test("this repository's workspace keeps its shape", () => {
	assert.deepEqual(check_workspace(disk_workspace()), []);
});
