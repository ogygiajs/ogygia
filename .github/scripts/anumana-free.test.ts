import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import { anumana_problems } from './anumana-free.ts';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'anumana-free.ts');
const PLANTED = dedent`
	import { rare } from "anumana/code";
	if (rare("x")) go();
`;
const bytes = (s: string) => new TextEncoder().encode(s);

test('a built file that imports anumana fails the check, naming the file', () => {
	assert.deepEqual(
		anumana_problems('@x/pkg', [{ path: 'dist/index.js', bytes: bytes(PLANTED) }], {}),
		['@x/pkg: dist/index.js contains "anumana"']
	);
	assert.deepEqual(
		anumana_problems('@x/pkg', [{ path: 'dist/index.d.ts', bytes: bytes('// see anumana') }], {}),
		['@x/pkg: dist/index.d.ts contains "anumana"']
	);
});

test('a packed manifest that depends on anumana in any runtime field fails the check', () => {
	const files = [{ path: 'dist/index.js', bytes: bytes('export const a = 1;') }];
	for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies'])
		assert.deepEqual(anumana_problems('@x/pkg', files, { [field]: { anumana: '^1.0.0' } }), [
			`@x/pkg: its packed package.json lists anumana in ${field}`
		]);
	assert.deepEqual(
		anumana_problems('@x/pkg', files, { devDependencies: { anumana: '^1.0.0' } }),
		[]
	);
});

test('the script fails on a planted import or dependency, passes a clean package, and fails on no dist', () => {
	const root = mkdtempSync(join(tmpdir(), 'anumana-free-test-'));
	try {
		const make = (name: string, code: string | null, extra: Record<string, unknown> = {}) => {
			const dir = join(root, name);
			mkdirSync(dir, { recursive: true });
			const manifest = { name, version: '1.0.0', type: 'module', files: ['dist'], ...extra };
			writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
			if (code !== null) {
				mkdirSync(join(dir, 'dist'));
				writeFileSync(join(dir, 'dist', 'index.js'), code);
			}
			return dir;
		};
		const run = (dir: string) => spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });

		const planted = run(make('planted', PLANTED));
		assert.equal(planted.status, 1);
		assert.match(planted.stderr, /planted: .*dist\/index\.js contains "anumana"/);

		const dep = run(make('dep', 'export const a = 1;', { dependencies: { anumana: '^1.0.0' } }));
		assert.equal(dep.status, 1);
		assert.match(dep.stderr, /dep: its packed package\.json lists anumana in dependencies/);

		const clean = run(make('clean', 'export const a = 1;'));
		assert.equal(clean.status, 0, clean.stderr);
		assert.match(clean.stdout, /no anumana in 1 built file\(s\)/);

		const unbuilt = run(make('unbuilt', null));
		assert.equal(unbuilt.status, 1);
		assert.match(unbuilt.stderr, /unbuilt: no built files in .*dist; build first/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
