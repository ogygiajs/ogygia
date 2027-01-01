import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import { GREW_OVER_BASE } from './size-pages.ts';

const E2E = parse(
	readFileSync(fileURLToPath(new URL('../workflows/e2e.yml', import.meta.url)), 'utf8')
) as { jobs: { size: { steps: { name?: string; run?: string }[] } } };
const STEP = E2E.jobs.size.steps.find((s) => s.name === 'Measure this PR against it')!.run!;
const BASELINE = dedent`
	A change.
	Size baseline: the router grew, on purpose
`;

/** What the size job's compare step exits with when the size tool exits `code`, under `body`. */
function step_exit(code: number, body: string): number {
	const bin = mkdtempSync(join(tmpdir(), 'size-step-'));
	writeFileSync(
		join(bin, 'node'),
		dedent`
			#!/bin/sh
			exit ${code}
		`
	);
	chmodSync(join(bin, 'node'), 0o755);
	const res = spawnSync('bash', ['--noprofile', '--norc', '-e', '-c', STEP], {
		env: { PATH: `${bin}:${process.env.PATH}`, HOME: bin, PR_BODY: body },
		encoding: 'utf8'
	});
	return res.status!;
}

test('the size job passes a size tool that passed', () => {
	assert.equal(step_exit(0, ''), 0);
});

test("growth over the base fails, unless the PR body says why on a 'Size baseline:' line", () => {
	assert.notEqual(step_exit(GREW_OVER_BASE, 'A change.'), 0);
	assert.equal(step_exit(GREW_OVER_BASE, BASELINE), 0);
});

test("a 'Size baseline:' line waives only growth over the base: a budget, a program in the wrong boot or a crash still fails (#2684)", () => {
	for (const code of [1, 2, 137]) assert.notEqual(step_exit(code, BASELINE), 0, `exit ${code}`);
});
