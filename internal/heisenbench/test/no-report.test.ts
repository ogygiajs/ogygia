// A BENCH FILE THAT WRITES NO REPORT FAILS THE GATE (#3143): two bench files threw after counting,
// so they wrote no report, and the full gate still passed with their functions dropped to "not run
// by a bench". The gate names each bench file that wrote no report, with its error, and fails.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readlinkSync,
	realpathSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	bench_packages,
	heisenbench_cli_file,
	heisenbench_dir,
	REPO_ROOT
} from '../src/heisenbench.ts';

const GATE = fileURLToPath(new URL('../src/unmeasured.ts', import.meta.url));
const FIXTURES = ['counts.bench.ts', 'throws.bench.ts'];
const REAL = heisenbench_dir();

const made: string[] = [];
after(() => {
	for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A new empty folder in the OS temp dir, removed once the tests are done. */
function temp(): string {
	const dir = mkdtempSync(join(tmpdir(), 'og-no-report-'));
	made.push(dir);
	return dir;
}

/** A Heisenbench package that is the installed one but for two commands. It lives in a new root of its
 *  own (its `heisenbench` folder, the two fixtures it counts, and the `node_modules` the gate links it
 *  in), so the gate run on it never writes the repository's shared link. `run` counts
 *  ./fixtures/counts.bench.ts in place of each bench file; for `o.throws` it counts and then throws,
 *  writing no report, for `o.killed` it counts and then kills itself with SIGKILL, writing no report,
 *  for `o.report` it counts and then writes `o.report.text` as the file's report, and for
 *  `o.case_throws` it counts ./fixtures/throws.bench.ts, whose case throws, and for `o.late` it
 *  counts, writing its report, and then exits `o.late.code` or kills itself with `o.late.signal`.
 *  `unmeasured` writes its report and passes, so only the bench files can fail the gate. */
function stand_in(o: {
	throws?: string;
	killed?: string;
	report?: { file: string; text: string };
	case_throws?: string;
	late?: { file: string; code?: number; signal?: NodeJS.Signals };
}): string {
	const root = temp();
	const dir = join(root, 'heisenbench');
	mkdirSync(dir);
	for (const name of FIXTURES)
		copyFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), join(root, name));
	const FIXTURE = join(root, FIXTURES[0]);
	const CASE_THROWS = join(root, FIXTURES[1]);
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
const fixture = args[1] === ${JSON.stringify(o.case_throws ?? null)} ? ${JSON.stringify(CASE_THROWS)} : ${JSON.stringify(FIXTURE)};
const counted = ['run', fixture, ...args.slice(2)];
const late = ${JSON.stringify(o.late ?? null)};
if (late && args[1] === late.file) {
	real(counted);
	if (late.signal) process.kill(process.pid, late.signal);
	process.exit(late.code);
}
const bad = [${JSON.stringify(o.throws ?? null)}, ${JSON.stringify(o.killed ?? null)}, ${JSON.stringify(o.report?.file ?? null)}];
if (!bad.includes(args[1])) process.exit(real(counted));
real(counted.map((a) => (a === out ? out + '.counted' : a)));
if (args[1] === bad[1]) process.kill(process.pid, 'SIGKILL');
if (args[1] === bad[2]) (await import('node:fs')).writeFileSync(out, ${JSON.stringify(o.report?.text ?? '')});
else throw new Error('a bench threw after counting');
`
	);
	return dir;
}

/** The full gate (`--full --no-record`) run with `heisenbench` (a {@link stand_in}) into a new folder,
 *  linking it under the stand-in's own root: how it ended, what it said, and its gate.md. */
function full_gate(heisenbench: string): {
	status: number | null;
	said: string;
	md: string;
	out: string;
} {
	const out = temp();
	const run = spawnSync(process.execPath, [GATE, '--full', '--no-record', '--out', out], {
		cwd: REPO_ROOT,
		env: {
			...process.env,
			HEISENBENCH_DIR: heisenbench,
			HEISENBENCH_LINK_ROOT: dirname(heisenbench)
		},
		encoding: 'utf8'
	});
	return {
		status: run.status,
		said: `${run.stdout}${run.stderr}`,
		md: readFileSync(join(out, 'gate.md'), 'utf8'),
		out
	};
}

const SHARED_LINK = join(REPO_ROOT, 'node_modules', '@bench', 'heisenbench');

const FILES = bench_packages().flatMap((p) => p.files.map((f) => relative(REPO_ROOT, f)));

test('a bench file that throws after counting writes no report, and the full gate fails, naming the file, its exit, its error and its log', () => {
	const gate = full_gate(stand_in({ throws: FILES[0] }));
	assert.equal(gate.status, 1, `the gate passed:\n${gate.said}`);
	assert.match(gate.md, /1 bench file left no report the gate can read/);
	assert.ok(
		gate.md.includes(
			`the bench file ${FILES[0]} (exited 1) left no report the gate can read: it wrote no report, and its error is Error: a bench threw after counting.`
		),
		gate.md
	);
	assert.ok(gate.md.includes(`Its log: ${join(gate.out, 'logs', 'bench-0.log')}`), gate.md);
	assert.match(
		gate.said,
		new RegExp(`${FILES.length - 1} of ${FILES.length} bench files wrote a report`)
	);
});

test('a bench case that throws fails the full gate, though its file wrote a report', () => {
	const gate = full_gate(stand_in({ case_throws: FILES[1] }));
	assert.equal(gate.status, 1, `the gate passed:\n${gate.said}`);
	assert.match(gate.md, /1 bench case threw/);
	assert.match(gate.md, /a case threw/);
	assert.doesNotMatch(gate.md, /left no report/);
});

test('an empty bench report fails the full gate, naming the file and its report', () => {
	const gate = full_gate(stand_in({ report: { file: FILES[0], text: '' } }));
	assert.equal(gate.status, 1, `the gate passed:\n${gate.said}`);
	assert.ok(
		gate.md.includes(`the bench file ${FILES[0]} (exited 0) left no report the gate can read`),
		gate.md
	);
	assert.ok(gate.md.includes(`${join(gate.out, 'bench', '0.json')} is not JSON`), gate.md);
	assert.match(gate.md, /https:\/\/ogygiajs\.dev\/e\/bench_no_report\?/);
});

test('a bench report with no cases fails the full gate, naming the file and its report', () => {
	const gate = full_gate(stand_in({ report: { file: FILES[0], text: '{}' } }));
	assert.equal(gate.status, 1, `the gate passed:\n${gate.said}`);
	assert.ok(
		gate.md.includes(`the bench file ${FILES[0]} (exited 0) left no report the gate can read`),
		gate.md
	);
	assert.ok(gate.md.includes(`${join(gate.out, 'bench', '0.json')} has no cases`), gate.md);
});

test('a bench file killed by a signal fails the full gate, naming the file and the signal', () => {
	const gate = full_gate(stand_in({ killed: FILES[0] }));
	assert.equal(gate.status, 1, `the gate passed:\n${gate.said}`);
	assert.ok(
		gate.md.includes(
			`the bench file ${FILES[0]} (killed by SIGKILL) left no report the gate can read`
		),
		gate.md
	);
});

test('a bench file killed by a signal after writing a report with cases fails the full gate, naming the file and the signal', () => {
	const gate = full_gate(stand_in({ late: { file: FILES[0], signal: 'SIGKILL' } }));
	assert.equal(gate.status, 1, `the gate passed:\n${gate.said}`);
	assert.ok(
		gate.md.includes(
			`the bench file ${FILES[0]} (killed by SIGKILL) left no report the gate can read: it failed though no case in its report ${join(gate.out, 'bench', '0.json')} threw`
		),
		gate.md
	);
});

test('a bench file that exits 1 after writing a report where no case threw fails the full gate, naming the file and its exit', () => {
	const gate = full_gate(stand_in({ late: { file: FILES[0], code: 1 } }));
	assert.equal(gate.status, 1, `the gate passed:\n${gate.said}`);
	assert.ok(
		gate.md.includes(
			`the bench file ${FILES[0]} (exited 1) left no report the gate can read: it failed though no case in its report ${join(gate.out, 'bench', '0.json')} threw`
		),
		gate.md
	);
});

test('a bench report with a case that is not an object with a name and a file fails the full gate, naming the file and the case', () => {
	const gate = full_gate(stand_in({ report: { file: FILES[0], text: '{"cases": [null]}' } }));
	assert.equal(gate.status, 1, `the gate passed:\n${gate.said}`);
	assert.ok(
		gate.md.includes(
			`the bench file ${FILES[0]} (exited 0) left no report the gate can read: its report ${join(gate.out, 'bench', '0.json')} has a malformed case at index 0: null`
		),
		gate.md
	);
});

test('a bench report with a huge malformed case fails the full gate with a short message and a short link', () => {
	const huge = JSON.stringify({ cases: [{ name: 5, blob: 'x'.repeat(500_000) }] });
	const gate = full_gate(stand_in({ report: { file: FILES[0], text: huge } }));
	assert.equal(gate.status, 1, `the gate passed:\n${gate.said}`);
	assert.ok(gate.md.includes('has a malformed case at index 0: {"name":5,"blob":"xxx'), gate.md);
	assert.ok(gate.md.length < 20_000, `gate.md is ${gate.md.length} characters long`);
});

test('the full gate run on a stand-in Heisenbench links it under its own root, not at the shared node_modules link', () => {
	const dir = stand_in({ throws: FILES[0] });
	full_gate(dir);
	let shared: string | null = null;
	try {
		shared = resolve(dirname(SHARED_LINK), readlinkSync(SHARED_LINK));
	} catch {
		// @why no shared link yet is fine: another test file creates it, and this one must not (test: no-report.test.ts › the full gate run on a stand-in Heisenbench links it under its own root, not at the shared node_modules link)
	}
	assert.notEqual(shared, dir);
	assert.equal(
		realpathSync(join(dirname(dir), 'node_modules', '@bench', 'heisenbench')),
		realpathSync(dir)
	);
});
