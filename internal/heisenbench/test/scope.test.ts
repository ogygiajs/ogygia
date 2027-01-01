import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stub_of } from '../src/stubs.ts';
import {
	changes_of,
	file_of_function,
	LEDGER,
	gate_closure,
	module_graph,
	plan,
	reach,
	reaches_any,
	resolve_bare,
	unit_of,
	type Unit
} from '../src/scope.ts';

const unit = (dir: string, name: string, exports?: unknown, imports?: unknown): Unit => ({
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

const NO_GATE: ReadonlySet<string> = new Set();

test('a root file outside every package runs everything', () => {
	assert.deepEqual(changes_of(['pnpm-lock.yaml'], UNITS, NO_GATE), {
		everything: true,
		because: 'pnpm-lock.yaml'
	});
	assert.deepEqual(changes_of(['.github/workflows/heisenbench.yml'], UNITS, NO_GATE), {
		everything: true,
		because: '.github/workflows/heisenbench.yml'
	});
});

test("a change to a file the gate's own run loads runs everything, though a package holds it", () => {
	const gate = new Set(['internal/heisenbench/src/unmeasured.ts', 'internal/macros/src/plugin.ts']);
	const units = [...UNITS, unit('internal/heisenbench', 'hb'), unit('internal/macros', 'macros')];
	assert.deepEqual(
		changes_of(['packages/core/src/a.ts', 'internal/macros/src/plugin.ts'], units, gate),
		{
			everything: true,
			because: 'internal/macros/src/plugin.ts'
		}
	);
	assert.deepEqual(changes_of(['internal/heisenbench/src/unmeasured.ts'], units, gate), {
		everything: true,
		because: 'internal/heisenbench/src/unmeasured.ts'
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
		UNITS,
		NO_GATE
	);
	assert.deepEqual(changes, {
		everything: false,
		paths: new Set(['README.md', 'packages/core/src/a.ts'])
	});
});

test('a Markdown file outside every package is placed like a package file, not a reason to run everything', () => {
	const changes = changes_of(
		['internal/notes/FORMAL.md', '.claude/skills/ogygia/SKILL.md'],
		UNITS,
		NO_GATE
	);
	assert.deepEqual(changes, {
		everything: false,
		paths: new Set(['internal/notes/FORMAL.md', '.claude/skills/ogygia/SKILL.md'])
	});
	const g = graph_of({
		'packages/core/bench/a.bench.ts': `const doc = new URL('../../../internal/notes/FORMAL.md', import.meta.url);`,
		'packages/core/bench/b.bench.ts': ``,
		'internal/notes/FORMAL.md': ``
	});
	const picked = plan({
		changed: new Set(['internal/notes/FORMAL.md']),
		benches: ['packages/core/bench/a.bench.ts', 'packages/core/bench/b.bench.ts'].map((file) => ({
			file,
			reached: reach([file], g)
		})),
		tests: [],
		fresh: [],
		contracts: []
	});
	assert.deepEqual(picked.benches, ['packages/core/bench/a.bench.ts']);
});

test("a change to the exemption ledger widens nothing, though the gate's own run reads it", () => {
	const units = [...UNITS, unit('internal/heisenbench', 'hb')];
	const gate = new Set([LEDGER, 'internal/heisenbench/src/unmeasured.ts']);
	assert.deepEqual(changes_of([LEDGER, 'packages/core/src/a.ts'], units, gate), {
		everything: false,
		paths: new Set(['packages/core/src/a.ts'])
	});
});

test('the exemption ledger the scope names is the file the gate reads', () => {
	assert.ok(existsSync(fileURLToPath(new URL(`../../../${LEDGER}`, import.meta.url))));
});

test("a document in the gate's folder that no gate file loads is not in its closure", () => {
	const g = graph_of({
		'internal/heisenbench/src/unmeasured.ts': ``,
		'internal/heisenbench/README.md': ``
	});
	assert.ok(!gate_closure(g).has('internal/heisenbench/README.md'));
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
		'packages/core/src/index.ts',
		'packages/core/package.json'
	]);
	assert.deepEqual(resolve_bare('@x/core/wire', null, UNITS, files, dirs), [
		'packages/core/src/wire/node.ts',
		'packages/core/src/wire/browser.ts',
		'packages/core/package.json'
	]);
});

test('a # specifier resolves through its own package imports, and only there', () => {
	const files = new Set(['packages/core/src/contract/hash.ts']);
	const dirs = new Set(['packages/core', 'packages/core/src', 'packages/core/src/contract']);
	assert.deepEqual(resolve_bare('#hash', UNITS[0]!, UNITS, files, dirs), [
		'packages/core/src/contract/hash.ts',
		'packages/core/package.json'
	]);
	assert.deepEqual(resolve_bare('#hash', null, UNITS, files, dirs), []);
});

test('an exports entry that names nothing falls back to the whole package, and an outside package to nothing', () => {
	const files = new Set(['packages/flags/src/a.ts']);
	const dirs = new Set(['packages/flags', 'packages/flags/src']);
	assert.deepEqual(resolve_bare('@x/flags/missing', null, UNITS, files, dirs), [
		'packages/flags/',
		'packages/flags/package.json'
	]);
	assert.deepEqual(resolve_bare('@x/flags/other', null, UNITS, files, dirs), [
		'packages/flags/',
		'packages/flags/package.json'
	]);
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

test("the gate's closure is what its own files and the packages' tsdown configs run, through macros", () => {
	const g = graph_of({
		'internal/heisenbench/src/unmeasured.ts': `import './macros.ts'; const x = new URL('../unmeasured.json', import.meta.url);`,
		'internal/heisenbench/src/macros.ts': `import '../../macros/src/plugin.ts'; const s = new URL('../../../packages/core/src/', import.meta.url);`,
		'internal/heisenbench/unmeasured.json': ``,
		'internal/macros/src/plugin.ts': ``,
		'packages/core/tsdown.config.ts': `import './build/macros.ts';`,
		'packages/core/build/macros.ts': ``,
		'packages/core/src/index.ts': ``
	});
	const gate = gate_closure(g);
	for (const f of [
		'internal/heisenbench/src/unmeasured.ts',
		'internal/heisenbench/unmeasured.json',
		'internal/macros/src/plugin.ts',
		'packages/core/tsdown.config.ts',
		'packages/core/build/macros.ts'
	])
		assert.ok(gate.has(f), f);
	assert.ok(!gate.has('packages/core/src/index.ts'));
});

test('a folder URL ending in a slash is read, never run as its index file', () => {
	const g = graph_of({
		'packages/core/test/a.test.ts': `const src = new URL('../src/', import.meta.url);`,
		'packages/core/src/index.ts': `import './deep.ts';`,
		'packages/core/src/deep.ts': ``
	});
	assert.deepEqual([...g.get('packages/core/test/a.test.ts')!], ['packages/core/src/']);
	assert.ok(!reach(['packages/core/test/a.test.ts'], g).run.has('packages/core/src/index.ts'));
});

test('a path to a folder with an index file runs that index file', () => {
	const g = graph_of({
		'packages/core/src/a.ts': `import './wire';`,
		'packages/core/src/wire/index.ts': ``
	});
	assert.deepEqual([...g.get('packages/core/src/a.ts')!], ['packages/core/src/wire/index.ts']);
});

test('a dynamic import and an export star are edges', () => {
	const g = graph_of({
		'packages/core/src/a.ts': `const m = await import('./b.ts');`,
		'packages/core/src/c.ts': `export * from './d.ts';`,
		'packages/core/src/b.ts': ``,
		'packages/core/src/d.ts': ``
	});
	assert.deepEqual([...g.get('packages/core/src/a.ts')!], ['packages/core/src/b.ts']);
	assert.deepEqual([...g.get('packages/core/src/c.ts')!], ['packages/core/src/d.ts']);
});

test('a # specifier its package does not map falls back to the whole package', () => {
	const dirs = new Set(['packages/core']);
	assert.deepEqual(resolve_bare('#nope', UNITS[0]!, UNITS, new Set(), dirs), [
		'packages/core/',
		'packages/core/package.json'
	]);
});

test('a path sits in the deepest package that holds it', () => {
	const units = [unit('packages/core', 'core'), unit('packages/core/e2e/app', 'app')];
	assert.equal(unit_of('packages/core/e2e/app/src/x.ts', units)?.dir, 'packages/core/e2e/app');
	assert.equal(unit_of('packages/core/src/x.ts', units)?.dir, 'packages/core');
});

test("a package's package.json is an edge of every import that resolves through it", () => {
	const g = graph_of({
		'packages/flags/bench/a.bench.ts': `import { w } from '@x/core/wire';`,
		'packages/core/src/wire/node.ts': ``,
		'packages/core/src/wire/browser.ts': ``,
		'packages/core/package.json': ``
	});
	assert.ok(reach(['packages/flags/bench/a.bench.ts'], g).read.has('packages/core/package.json'));
});

test('the specifiers the bench preload stubs are edges to their stubs, the native twin too', () => {
	const g = graph_of({
		'packages/core/src/server/x.ts': `import { sign } from 'ogygia:server/sign'; import { env } from '$app/env'; import 'ogygia:server/region-endpoint';`,
		'packages/core/src/runtime/hydrate-core.ts': `import { hydrate } from 'svelte';`,
		'packages/core/bench/page.ts': `const at = 'https://shop.example.test/_app/ogygia/' + name;`,
		'packages/core/test/_stubs/server.sign.ts': ``,
		'packages/core/test/_stubs/app-env.ts': ``,
		'packages/core/test/_stubs/server.region-endpoint.ts': ``,
		'packages/core/test/_stubs/server.region-endpoint.native.ts': ``,
		'packages/core/test/_stubs/svelte-hydrate.ts': ``,
		'packages/core/test/_stubs/island-module.ts': ``
	});
	assert.deepEqual([...g.get('packages/core/src/server/x.ts')!].sort(), [
		'packages/core/test/_stubs/app-env.native.ts',
		'packages/core/test/_stubs/app-env.ts',
		'packages/core/test/_stubs/server.region-endpoint.native.ts',
		'packages/core/test/_stubs/server.region-endpoint.ts',
		'packages/core/test/_stubs/server.sign.native.ts',
		'packages/core/test/_stubs/server.sign.ts'
	]);
	assert.deepEqual(
		[...g.get('packages/core/src/runtime/hydrate-core.ts')!],
		[
			'packages/core/test/_stubs/svelte-hydrate.native.ts',
			'packages/core/test/_stubs/svelte-hydrate.ts'
		]
	);
	assert.deepEqual(
		[...g.get('packages/core/bench/page.ts')!],
		[
			'packages/core/test/_stubs/island-module.native.ts',
			'packages/core/test/_stubs/island-module.ts'
		]
	);
});

const reached = (run: string[], read: string[] = run) => ({
	run: new Set(run),
	read: new Set(read)
});

test('every contracted function is checked, even one no root that touches the change runs', () => {
	const p = plan({
		changed: new Set(['packages/machine/src/lru.ts']),
		benches: [
			{
				file: 'packages/machine/bench/lru.bench.ts',
				reached: reached(['packages/machine/src/lru.ts'])
			},
			{
				file: 'packages/core/bench/seed.bench.ts',
				reached: reached(['packages/core/src/seed-index.ts'])
			}
		],
		tests: [{ pkg: 'core', reached: reached(['packages/core/src/seed-index.ts']) }],
		fresh: [],
		contracts: ['packages/core/src/seed-index.ts > SeedIndex > plan']
	});
	assert.deepEqual([...p.checked], ['packages/core/src/seed-index.ts > SeedIndex > plan']);
	assert.deepEqual(p.benches, [
		'packages/machine/bench/lru.bench.ts',
		'packages/core/bench/seed.bench.ts'
	]);
	assert.deepEqual(p.packages, ['core']);
});

test('a bench that reads a changed file runs; one that reaches neither the change nor a checked file does not', () => {
	const p = plan({
		changed: new Set(['packages/core/bench/data/x.json']),
		benches: [
			{
				file: 'packages/core/bench/a.bench.ts',
				reached: reached(['packages/core/bench/a.bench.ts'], ['packages/core/bench/data/x.json'])
			},
			{ file: 'packages/flags/bench/b.bench.ts', reached: reached(['packages/flags/src/b.ts']) }
		],
		tests: [{ pkg: 'flags', reached: reached(['packages/flags/src/b.ts']) }],
		fresh: [],
		contracts: []
	});
	assert.deepEqual(p.benches, ['packages/core/bench/a.bench.ts']);
	assert.deepEqual(p.packages, []);
});

test("a new function's file pulls in every package whose tests run it, another package's too", () => {
	const p = plan({
		changed: new Set(['packages/core/src/contract/hash.ts']),
		benches: [],
		tests: [
			{ pkg: 'compiler', reached: reached(['packages/core/src/contract/hash.ts']) },
			{ pkg: 'core', reached: reached(['packages/core/src/other.ts']) }
		],
		fresh: ['packages/core/src/contract/hash.ts > twin'],
		contracts: []
	});
	assert.deepEqual(p.packages, ['compiler']);
});

test('a deleted native twin stays an edge, so a bench that loaded it is picked when it goes', () => {
	const g = graph_of({
		'packages/core/bench/server.bench.ts': `import 'ogygia:server/region-endpoint';`,
		'packages/core/test/_stubs/server.region-endpoint.ts': ``
	});
	const p = plan({
		changed: new Set(['packages/core/test/_stubs/server.region-endpoint.native.ts']),
		benches: [
			{
				file: 'packages/core/bench/server.bench.ts',
				reached: reach(['packages/core/bench/server.bench.ts'], g)
			}
		],
		tests: [],
		fresh: [],
		contracts: []
	});
	assert.deepEqual(p.benches, ['packages/core/bench/server.bench.ts']);
});

test("the hydrate core's svelte loads its stand-in whatever query its URL carries", () => {
	assert.equal(
		stub_of('svelte', 'file:///r/packages/core/src/runtime/hydrate-core.ts?heisenbench_gen=3'),
		'svelte-hydrate'
	);
	assert.equal(stub_of('svelte', 'file:///r/packages/core/src/runtime/other.ts?x=1'), null);
});
