/**
 * `ogygia/dollar-members` (./plugin.ts): a member the build rewrites starts with `$`, and only the
 * type a macro hands out declares one. Linted for real: a package file in a temporary tree, the
 * repository's plugin.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint');

/** The lines of `source`, as `rel` in a package tree, the rule reports. */
function reported(rel: string, source: string): number[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-dollar-members-'));
	try {
		const file = path.join(dir, rel);
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, source);
		const config = path.join(dir, '.oxlintrc.json');
		writeFileSync(
			config,
			JSON.stringify({
				plugins: ['typescript'],
				jsPlugins: [path.join(ROOT, 'internal/lint/plugin.ts')],
				rules: { 'ogygia/dollar-members': 'error' }
			})
		);
		let out = '';
		try {
			out = execFileSync(OXLINT, ['-c', config, '--format', 'unix', file], {
				cwd: dir,
				encoding: 'utf8'
			});
		} catch (e) {
			out = String((e as { stdout?: string }).stdout ?? '');
		}
		return [...out.matchAll(/:(\d+):\d+: .*dollar-members/g)].map((m) => Number(m[1]));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('a member of a macro written without its $ is refused; with it, it is not', () => {
	const source = dedent`
		const a = $hot.allow('grow', [1]);
		const b = $hot.$allow('grow', [1]);
		const c = other.allow;
	`;
	assert.deepEqual(reported('packages/demo/src/a.ts', source), [1]);
});

test('a $ member declared outside the type a macro hands out is refused', () => {
	const source = dedent`
		export class A {
			$go(): void {}
			go(): void {}
			get $kind(): number { return 0; }
		}
		export interface B {
			readonly $infer: number;
			$run(): void;
		}
		export const data = { $lib: 1, '$app/state': 2 };
	`;
	assert.deepEqual(reported('packages/demo/src/a.ts', source), [2, 4, 7, 8]);
});

test('the type $machine hands out declares the members the build rewrites, and only those', () => {
	const source = dedent`
		export class Run {
			$go(): boolean { return true; }
			$move(): boolean { return true; }
			$wait(): void {}
			get $kind(): number { return 0; }
			$stop(): void {}
		}
	`;
	assert.deepEqual(reported('packages/machine/src/run.ts', source), [6]);
});

test('in the file of class Run, another class or type declaring a rewritten member is refused', () => {
	const source = dedent`
		export class Run {
			$go(): boolean { return true; }
		}
		class Running extends Run {
			$move(): boolean { return true; }
		}
		export interface Moves {
			$wait(): void;
		}
	`;
	assert.deepEqual(reported('packages/machine/src/run.ts', source), [5, 8]);
});

test('a file outside package source is not linted', () => {
	assert.deepEqual(reported('apps/demo/src/a.ts', 'export class A { $go(): void {} }\n'), []);
});
