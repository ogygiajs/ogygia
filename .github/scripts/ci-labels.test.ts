import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const SCRIPT = new URL('./ci-labels.ts', import.meta.url).pathname;

/** ci-labels.ts as a gate step runs it: LABELS and GITHUB_OUTPUT in the env. */
function gate(set: string, labels: string) {
	const dir = mkdtempSync(join(tmpdir(), 'ci-labels-'));
	const output = join(dir, 'out');
	writeFileSync(output, '');
	try {
		const r = spawnSync(process.execPath, [SCRIPT, '--runs', set], {
			env: { ...process.env, LABELS: labels, GITHUB_OUTPUT: output },
			encoding: 'utf8'
		});
		return { status: r.status, output: readFileSync(output, 'utf8') };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('the gate writes run=true or run=false itself and exits 0 either way', () => {
	assert.deepEqual(gate('bench', '["ci:bench"]'), { status: 0, output: 'run=true\n' });
	assert.deepEqual(gate('bench', '[]'), { status: 0, output: 'run=false\n' });
	assert.deepEqual(gate('preview', '["ci:bench"]'), { status: 0, output: 'run=true\n' });
});

test('an unknown set or labels that are not a list fail the step out loud, never read as off', () => {
	for (const [set, labels] of [
		['benches', '["ci:bench"]'],
		['bench', 'null'],
		['bench', '{"a":1}']
	]) {
		const r = gate(set, labels);
		assert.notEqual(r.status, 0, `${set} ${labels}`);
		assert.equal(r.output, '', `${set} ${labels}`);
	}
});

test('no workflow reads the gate from its exit code: a throw would read as "off"', () => {
	for (const name of ['heisenbench.yml', 'pkg-pr-new.yml', 'coverage.yml']) {
		const yaml = readFileSync(new URL(`../workflows/${name}`, import.meta.url), 'utf8');
		assert.ok(/ci-labels\.ts --runs/.test(yaml), `${name} runs the gate`);
		assert.ok(
			!/(if|\|\|)\s+node \.github\/scripts\/ci-labels\.ts/.test(yaml),
			`${name} reads the gate from its exit code`
		);
	}
});
