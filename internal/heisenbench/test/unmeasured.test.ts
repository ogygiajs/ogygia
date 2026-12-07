import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT } from '../src/heisenbench.ts';

const GATE = fileURLToPath(new URL('../src/unmeasured.ts', import.meta.url));

const made: string[] = [];
after(() => {
	for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A new empty folder in the OS temp dir, removed once the tests are done. */
function temp_out(): string {
	const out = mkdtempSync(join(tmpdir(), 'og-gate-'));
	made.push(out);
	return out;
}

/** The gate's `--ids-only` run (no bench or test run) into `out`, named relative to the
 *  repository or as an absolute path. */
function gate(out: string, path: 'relative' | 'absolute' = 'relative'): SpawnSyncReturns<string> {
	const arg = path === 'relative' ? relative(REPO_ROOT, out) : out;
	return spawnSync(process.execPath, [GATE, '--ids-only', '--out', arg], {
		cwd: REPO_ROOT,
		encoding: 'utf8'
	});
}

/** The gate's inventory ids, from a run into `out`. */
function inventory_ids(out: string, path: 'relative' | 'absolute' = 'relative'): string[] {
	const run = gate(out, path);
	assert.equal(run.status, 0, `the gate failed:\n${run.stderr}`);
	const inventory = JSON.parse(readFileSync(join(out, 'inventory.json'), 'utf8')) as {
		functions: { id: string }[];
	};
	return inventory.functions.map((f) => f.id);
}

test("the gate names a core file's functions as its macros compile them: the code its benches and tests run", () => {
	const ids = inventory_ids(temp_out());
	const RULES = 'packages/core/src/runtime/rules.ts > ';
	const SCHEDULER = 'packages/core/src/runtime/load-scheduler.ts > LoadScheduler > #open_line > ';
	// `$rules(function note_mount …)` runs as `note_mount`
	assert.ok(ids.includes(`${RULES}note_mount`));
	assert.ok(!ids.some((id) => id.startsWith(`${RULES}$rules:`)));
	// a maker call the build checked runs as its trusted maker
	assert.ok(ids.includes(`${SCHEDULER}trustedPassQueue:0~e6e564 > holds`));
	assert.ok(!ids.some((id) => id.startsWith(`${SCHEDULER}passQueue:`)));
	// each id names the source file, never its mirror
	assert.ok(!ids.some((id) => id.includes('.heisenbench/')));
});

test('an absolute --out outside the repository is printed as that path, never as one relative to the repository', () => {
	const out = temp_out();
	const run = gate(out, 'absolute');
	assert.equal(run.status, 0, `the gate failed:\n${run.stderr}`);
	assert.ok(run.stdout.includes(`see ${join(out, 'gate.md')}`), run.stdout);
});

test('a folder the gate did not write is never cleared: the gate refuses it and its files stay', () => {
	const out = temp_out();
	writeFileSync(join(out, 'keep.txt'), 'mine');
	const run = gate(out, 'absolute');
	assert.notEqual(run.status, 0);
	assert.match(run.stderr, /did not write/);
	assert.equal(readFileSync(join(out, 'keep.txt'), 'utf8'), 'mine');
	assert.ok(!existsSync(join(out, 'inventory.json')));
});

test("the gate's own earlier output is cleared and written again", () => {
	const out = temp_out();
	assert.ok(inventory_ids(out, 'absolute').length > 0);
	writeFileSync(join(out, 'old.json'), '{}');
	assert.ok(inventory_ids(out, 'absolute').length > 0);
	assert.ok(!existsSync(join(out, 'old.json')));
});

test('a scoped run picks every contracted function and the benches and packages that run their files', () => {
	const out = temp_out();
	const run = spawnSync(process.execPath, [GATE, '--base', 'HEAD', '--plan-only', '--out', out], {
		cwd: REPO_ROOT,
		encoding: 'utf8'
	});
	assert.equal(run.status, 0, `the gate failed:\n${run.stderr}`);
	const plan = JSON.parse(readFileSync(join(out, 'plan.json'), 'utf8')) as {
		everything?: string;
		checked: string[];
		benches: string[];
		packages: string[];
	};
	if (plan.everything !== undefined) return;
	const inventory = JSON.parse(readFileSync(join(out, 'inventory.json'), 'utf8')) as {
		contracts?: { id: string }[];
	};
	const contracts = (inventory.contracts ?? []).map((c) => c.id).sort();
	assert.ok(contracts.length > 0);
	for (const id of contracts) assert.ok(plan.checked.includes(id), id);
	assert.ok(plan.benches.length > 0);
	assert.ok(plan.benches.every((b) => /\.bench\.[cm]?ts$/.test(b)));
	assert.ok(plan.packages.length > 0);
});
