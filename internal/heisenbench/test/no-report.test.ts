// A BENCH FILE THAT WRITES NO REPORT FAILS THE GATE (#3143): two bench files threw after counting,
// so they wrote no report, and the full gate still passed with their functions dropped to "not run
// by a bench". The gate names each bench file that wrote no report, with its error, and fails.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	bench_packages,
	heisenbench_cli_file,
	heisenbench_dir,
	link_heisenbench,
	REPO_ROOT
} from '../src/heisenbench.ts';

const GATE = fileURLToPath(new URL('../src/unmeasured.ts', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/counts.bench.ts', import.meta.url));
const REAL = heisenbench_dir();

const made: string[] = [];
after(() => {
	link_heisenbench(REAL);
	for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A new empty folder in the OS temp dir, removed once the tests are done. */
function temp(): string {
	const dir = mkdtempSync(join(tmpdir(), 'og-no-report-'));
	made.push(dir);
	return dir;
}

/** A Heisenbench package that is the installed one but for two commands. `run` counts
 *  ./fixtures/counts.bench.ts in place of each bench file, and for `throws` it counts and then
 *  throws, writing no report. `unmeasured` writes its report and passes, so a missing bench report is
 *  all that can fail the gate. */
function stand_in(throws: string): string {
	const dir = temp();
	for (const entry of readdirSync(REAL))
		if (entry !== 'dist') symlinkSync(join(REAL, entry), join(dir, entry));
	mkdirSync(join(dir, 'dist'));
	for (const entry of readdirSync(join(REAL, 'dist')))
		if (entry !== 'cli.js') symlinkSync(join(REAL, 'dist', entry), join(dir, 'dist', entry));
	const cli = heisenbench_cli_file(REAL);
	writeFileSync(
		join(dir, 'dist', 'cli.js'),
		`import { spawnSync } from 'node:child_process';
const args = process.argv.slice(2);
const real = (a) => spawnSync(process.execPath, ['--no-warnings', ${JSON.stringify(cli)}, ...a], { stdio: 'inherit' }).status ?? 1;
if (args[0] === 'unmeasured') process.exit((real(args), 0));
if (args[0] !== 'run') process.exit(real(args));
const out = args[args.indexOf('--out') + 1];
const counted = ['run', ${JSON.stringify(FIXTURE)}, ...args.slice(2)];
if (args[1] !== ${JSON.stringify(throws)}) process.exit(real(counted));
real(counted.map((a) => (a === out ? out + '.counted' : a)));
throw new Error('a bench threw after counting');
`
	);
	return dir;
}

test('a bench file that throws after counting writes no report, and the full gate fails, naming the file and its error', () => {
	const throws = relative(REPO_ROOT, bench_packages()[0]!.files[0]!);
	const out = temp();
	const run = spawnSync(process.execPath, [GATE, '--full', '--no-record', '--out', out], {
		cwd: REPO_ROOT,
		env: { ...process.env, HEISENBENCH_DIR: stand_in(throws) },
		encoding: 'utf8'
	});
	const said = `${run.stdout}${run.stderr}`;
	assert.equal(run.status, 1, `the gate passed:\n${said}`);
	const md = readFileSync(join(out, 'gate.md'), 'utf8');
	assert.match(md, /1 bench file wrote no report/);
	assert.ok(md.includes(`\`${throws}\``), md);
	assert.match(md, /a bench threw after counting/);
});
