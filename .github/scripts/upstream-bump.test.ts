// The upstream watcher's bump (./upstream-bump.ts): the line under test moves to the newest
// svelte and kit, and every line that pins its own versions stays where it is (#2262).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { catalog_bumped } from './upstream-bump.ts';

const WORKSPACE = `packages:
  - 'packages/*'
catalog:
  # svelte + kit
  svelte: 5.57.3
  '@sveltejs/kit': ^2.70.2
  '@sveltejs/vite-plugin-svelte': ^7.2.0
catalogs:
  peers:
    '@sveltejs/kit': '>=2.70.2 <4'
    svelte: ^5.56.8
  kit3:
    '@sveltejs/kit': 3.0.1
    svelte: 5.57.2
overrides:
  'a>b': ^1.0.0
`;

const LATEST = { svelte: '5.60.0', '@sveltejs/kit': '2.70.4' };

test('an exact svelte pin in the default catalog moves to the newest svelte', () => {
	const out = catalog_bumped(WORKSPACE, LATEST);
	assert.match(
		out,
		/^catalog:\n {2}# svelte \+ kit\n {2}svelte: 5\.60\.0\n {2}'@sveltejs\/kit': 2\.70\.4\n/m
	);
});

test('a named catalog keeps its own versions: the Kit 3 fixtures stay on Kit 3', () => {
	const out = catalog_bumped(WORKSPACE, LATEST);
	assert.match(out, /^ {2}kit3:\n {4}'@sveltejs\/kit': 3\.0\.1\n {4}svelte: 5\.57\.2\n/m);
	assert.match(
		out,
		/^ {2}peers:\n {4}'@sveltejs\/kit': '>=2\.70\.2 <4'\n {4}svelte: \^5\.56\.8\n/m
	);
	assert.equal(
		out.split('\n').filter((line, i) => line !== WORKSPACE.split('\n')[i]).length,
		2,
		'only the two default-catalog lines change'
	);
});

test('a default catalog without the entry is an error, never a quiet no-op', () => {
	const without = WORKSPACE.replace("  '@sveltejs/kit': ^2.70.2\n", '');
	assert.throws(() => catalog_bumped(without, LATEST), /@sveltejs\/kit/);
	assert.throws(() => catalog_bumped('packages: []\n', LATEST), /catalog/);
});

test('the watcher bumps through the script, from its own copy, on every line', () => {
	const yaml = readFileSync(new URL('../workflows/upstream-watch.yml', import.meta.url), 'utf8');
	assert.doesNotMatch(yaml, /pnpm -r update/, 'pnpm -r update skips exact catalog pins');
	assert.match(
		yaml,
		/node \.watch\/\.github\/scripts\/upstream-bump\.ts "\$\{\{ matrix\.kit_spec \}\}"/
	);
});
