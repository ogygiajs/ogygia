import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	changes_of,
	file_of_function,
	module_graph,
	reach,
	reaches_any,
	resolve_bare,
	type Unit
} from '../src/scope.ts';

const unit = (
	dir: string,
	name: string,
	exports: unknown = undefined,
	imports?: unknown
): Unit => ({
	dir,
	name,
	exports,
	imports
});

const UNITS: Unit[] = [
	unit(
		'packages/core',
		'@x/core',
		{
			'.': { types: './dist/index.d.ts', default: './dist/index.js' },
			'./wire': { node: './src/wire/node.ts', browser: './src/wire/browser.ts' }
		},
		{ '#hash': './src/contract/hash.ts' }
	),
	unit('packages/compiler', '@x/compiler', './src/index.ts'),
	unit('packages/flags', '@x/flags', { './missing': './src/nope.ts' })
];

const graph_of = (texts: Record<string, string>) =>
	module_graph(new Map(Object.entries(texts)), UNITS);

test('a change in the gate itself, or a root file outside every package, runs everything', () => {
	assert.deepEqual(changes_of(['internal/heisenbench/src/scope.ts'], UNITS), {
		everything: true,
		because: 'internal/heisenbench/src/scope.ts'
	});
	assert.deepEqual(changes_of(['pnpm-lock.yaml'], UNITS), {
		everything: true,
		because: 'pnpm-lock.yaml'
	});
	assert.deepEqual(changes_of(['.github/workflows/heisenbench.yml'], UNITS), {
		everything: true,
		because: '.github/workflows/heisenbench.yml'
	});
});

test('changesets, docs, lint config and other workflows never widen the scope', () => {
	const changes = changes_of(
		[
			'.changeset/a.md',
			'README.md',
			'.oxlintrc.json',
			'.github/workflows/e2e.yml',
			'packages/core/src/a.ts'
		],
		UNITS
	);
	assert.deepEqual(changes, { everything: false, paths: new Set(['packages/core/src/a.ts']) });
});

test('a bare specifier resolves every condition of its exports entry, and dist maps to src', () => {
	const files = new Set([
		'packages/core/src/index.ts',
		'packages/core/src/wire/node.ts',
		'packages/core/src/wire/browser.ts'
	]);
	const dirs = new Set(['packages/core', 'packages/core/src', 'packages/core/src/wire']);
	assert.deepEqual(resolve_bare('@x/core', null, UNITS, files, dirs), [
		'packages/core/src/index.ts',
		'packages/core/src/index.ts'
	]);
	assert.deepEqual(resolve_bare('@x/core/wire', null, UNITS, files, dirs), [
		'packages/core/src/wire/node.ts',
		'packages/core/src/wire/browser.ts'
	]);
});

test('a # specifier resolves through its own package imports, and only there', () => {
	const files = new Set(['packages/core/src/contract/hash.ts']);
	const dirs = new Set(['packages/core', 'packages/core/src', 'packages/core/src/contract']);
	assert.deepEqual(resolve_bare('#hash', UNITS[0]!, UNITS, files, dirs), [
		'packages/core/src/contract/hash.ts'
	]);
	assert.deepEqual(resolve_bare('#hash', null, UNITS, files, dirs), []);
});

test('an exports entry that names nothing falls back to the whole package, and an outside package to nothing', () => {
	const files = new Set(['packages/flags/src/a.ts']);
	const dirs = new Set(['packages/flags', 'packages/flags/src']);
	assert.deepEqual(resolve_bare('@x/flags/missing', null, UNITS, files, dirs), ['packages/flags/']);
	assert.deepEqual(resolve_bare('@x/flags/other', null, UNITS, files, dirs), ['packages/flags/']);
	assert.deepEqual(resolve_bare('svelte/compiler', null, UNITS, files, dirs), []);
});

test('a loose relative string is a path only in tests, benches and configs', () => {
	const g = graph_of({
		'packages/core/src/a.ts': `const up = '../b';`,
		'packages/core/src/b.ts': ``,
		'packages/core/test/a.test.ts': `run('../src/b.ts');`
	});
	assert.deepEqual([...g.get('packages/core/src/a.ts')!], []);
	assert.deepEqual([...g.get('packages/core/test/a.test.ts')!], ['packages/core/src/b.ts']);
});

test('a string of dots and slashes alone is never a path, even in a test', () => {
	const g = graph_of({
		'packages/core/test/a.test.ts': `const p = '../'; const q = './';`,
		'packages/core/src/b.ts': ``
	});
	assert.deepEqual([...g.get('packages/core/test/a.test.ts')!], []);
});

test('a new URL path is an edge in source too', () => {
	const g = graph_of({
		'packages/core/src/a.ts': `new URL('./b.ts', import.meta.url);`,
		'packages/core/src/b.ts': ``
	});
	assert.deepEqual([...g.get('packages/core/src/a.ts')!], ['packages/core/src/b.ts']);
});

test('a folder named by a run is read but its files are not followed', () => {
	const g = graph_of({
		'packages/core/src/a.ts': `new URL('../data', import.meta.url);`,
		'packages/core/data/x.ts': `import '../src/deep.ts';`,
		'packages/core/src/deep.ts': ``
	});
	const { run, read } = reach(['packages/core/src/a.ts'], g);
	assert.deepEqual([...run], ['packages/core/src/a.ts']);
	assert.ok(read.has('packages/core/data/x.ts'));
	assert.ok(!read.has('packages/core/src/deep.ts'));
});

test('a test in one package that imports another package by path reaches that file', () => {
	const g = graph_of({
		'packages/compiler/test/x.test.ts': `import { h } from '../../core/src/contract/hash.ts';`,
		'packages/core/src/contract/hash.ts': `import { u } from './util.ts';`,
		'packages/core/src/contract/util.ts': ``
	});
	const fresh = new Set([file_of_function('packages/core/src/contract/util.ts > u')]);
	assert.ok(reaches_any(reach(['packages/compiler/test/x.test.ts'], g).run, fresh));
});

test('a test that imports another package by name reaches its source through exports', () => {
	const g = graph_of({
		'packages/compiler/test/x.test.ts': `import { core } from '@x/core';`,
		'packages/core/src/index.ts': `export * from './wire/node.ts';`,
		'packages/core/src/wire/node.ts': ``
	});
	const { run } = reach(['packages/compiler/test/x.test.ts'], g);
	assert.ok(run.has('packages/core/src/wire/node.ts'));
});

test('a test that never reaches the changed file is out of scope', () => {
	const g = graph_of({
		'packages/compiler/test/x.test.ts': `import { c } from '../src/index.ts';`,
		'packages/compiler/src/index.ts': ``,
		'packages/core/src/contract/hash.ts': ``
	});
	assert.ok(
		!reaches_any(
			reach(['packages/compiler/test/x.test.ts'], g).run,
			new Set(['packages/core/src/contract/hash.ts'])
		)
	);
});
