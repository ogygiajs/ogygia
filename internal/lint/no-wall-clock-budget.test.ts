// `ogygia/no-wall-clock-budget` (./plugin.ts): a test never caps the real time something took. A busy
// runner makes everything slower, so such a cap fails while the code is fine (#2215, #2226, #2230,
// #2363). A lower bound stays allowed: load only adds time.
// Linted for real: a test file in a temporary tree, the repository's plugin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint');

/** The lines of `source`, as `rel` in a package tree, the rule reports. */
function reported(rel: string, source: string): number[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-no-wall-clock-budget-'));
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
				rules: { 'ogygia/no-wall-clock-budget': 'error' }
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
		return [...out.matchAll(/:(\d+):\d+: .*no-wall-clock-budget/g)].map((m) => Number(m[1]));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const SOURCE = `import { expect } from 'vitest';
const t0 = performance.now();
expect(performance.now() - t0).toBeLessThan(200);
const ms = performance.now() - t0;
expect(ms).toBeLessThanOrEqual(1000);
expect(Date.now() - t0, 'quick').toBeLessThan(5000);
expect(performance.now() - t0).toBeGreaterThanOrEqual(100);
const steps = 3;
expect(steps).toBeLessThan(10);
const sim = world.loop.now;
expect(sim).toBeLessThan(31_000);
let took = 0;
took = Date.now() - t0;
expect.soft(took).toBeLessThan(10);
`;

test('a test that caps the real time something took is refused, read straight or through a name', () => {
	assert.deepEqual(reported('packages/demo/test/budget.test.ts', SOURCE), [3, 5, 6, 14]);
});

test('a lower bound on real time, a cap on counted work and a cap on simulated time are allowed', () => {
	const lines = reported('packages/demo/test/budget.test.ts', SOURCE);
	for (const line of [7, 9, 11]) assert.ok(!lines.includes(line), `line ${line} is reported`);
});

test('source outside test files is not judged', () => {
	assert.deepEqual(reported('packages/demo/src/budget.ts', SOURCE), []);
});
