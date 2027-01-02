// `ogygia/no-hand-generation` (./plugin.ts, #2600): a `let` or numeric field incremented with ++,
// captured into a variable and compared with `===` to that captured copy is a hand-kept generation
// counter: use world() / scope().task() instead. Linted for real: files in a temporary tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint');

/** The lines the rule reports over `source`, written at `rel` in a temporary tree. */
function reported(rel: string, source: string): number[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-no-hand-generation-'));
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
				rules: { 'ogygia/no-hand-generation': 'error' }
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
		return [...out.matchAll(/:(\d+):\d+: .*no-hand-generation/g)].map((m) => Number(m[1]));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('a let counter incremented with ++ and compared to a captured copy is reported', () => {
	const source = dedent`
		let generation = 0;
		export function start(): () => boolean {
			const mine = generation;
			generation++;
			return () => generation === mine;
		}
	`;
	assert.deepEqual(reported('packages/demo/src/generation.ts', source), [5]);
});

test('a class field counter incremented with ++ and compared to a captured copy is reported', () => {
	const source = dedent`
		export class Box {
			#gen = 0;
			next(): void {
				this.#gen++;
			}
			stale(mine: number): boolean {
				return this.#gen === mine;
			}
			capture(): boolean {
				const mine = this.#gen;
				this.next();
				return this.#gen === mine;
			}
		}
	`;
	assert.deepEqual(reported('packages/demo/src/box.ts', source), [12]);
});

test('an inequality check against the captured copy is the same pattern', () => {
	const source = dedent`
		let version = 0;
		export function bump(): void {
			version++;
		}
		export function moved(): boolean {
			const before = version;
			if (version !== before) return true;
			return false;
		}
	`;
	assert.deepEqual(reported('packages/demo/src/version.ts', source), [7]);
});

test('a counter without a captured comparison, a literal comparison, or a stamp from elsewhere is not reported', () => {
	const source = dedent`
		let count = 0;
		export function bump(): void {
			count++;
		}
		export function is_zero(): boolean {
			return count === 0;
		}
		declare const machine: { epoch: number };
		export function still_current(mine: number): boolean {
			return machine.epoch === mine;
		}
		let ok = false;
		export function toggle(): void {
			ok = !ok;
		}
		export function is_ok(): boolean {
			return ok === true;
		}
	`;
	assert.deepEqual(reported('packages/demo/src/counters.ts', source), []);
});

test('a world stamp and scope().task() are the answer, not reported', () => {
	const source = dedent`
		import { world } from '@ogygia/machine';
		const pages = world();
		export function make(): number {
			return pages.stamp();
		}
		export function current(made: number): boolean {
			return pages.fresh(made);
		}
	`;
	assert.deepEqual(reported('packages/demo/src/worlded.ts', source), []);
});

test('a waiver names the rule and its reason', () => {
	const source = dedent`
		let gen = 0;
		export function start(): boolean {
			const mine = gen;
			gen++;
			// oxlint-disable-next-line ogygia/no-hand-generation -- ends a loop, not a stale answer
			return gen === mine;
		}
	`;
	assert.deepEqual(reported('packages/demo/src/waived.ts', source), []);
});

test('code outside package source is not linted', () => {
	const source = dedent`
		let gen = 0;
		export function start() {
			const mine = gen;
			gen++;
			return gen === mine;
		}
	`;
	assert.deepEqual(reported('apps/site/src/generation.ts', source), []);
	assert.deepEqual(reported('packages/demo/test/generation.test.ts', source), []);
});
