// THE STABLE GATE (a step of e2e.yml's `check` job, and `pnpm stable` before a merge): every unit
// test file a change adds or edits runs several more times, each in a new order and with the CPU kept
// busy, so a test that passes only on a quiet machine or in one order fails here, before it reaches
// main and costs every later PR a rerun. Only the changed files run, on the libraries `check` built.
//
//   node .github/scripts/stable-tests.ts [--base <ref> | --files <a,b>] [--runs <n>]
//
// The base defaults to HEAD^1 (a PR's merge commit: its first parent is the base branch's tip).
// Locally: `pnpm stable`, which compares against origin/main. Run by plain node.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';

/** A unit test file vitest runs (Playwright's `*.spec.ts` suites are left to the e2e jobs). */
const UNIT_TEST = /\.test\.[cm]?[jt]sx?$/;
const VITEST_CONFIGS = ['vitest.config.ts', 'vitest.config.mts', 'vitest.config.js'] as const;

/** The changed unit test files, grouped by the folder whose vitest config runs them. */
export function plan(
	changed: readonly string[],
	has_config: (dir: string) => boolean
): Map<string, string[]> {
	const groups = new Map<string, string[]>();
	for (const file of changed) {
		if (!UNIT_TEST.test(file) || file.includes('/fixtures/')) continue;
		let dir = path.posix.dirname(file);
		while (dir !== '.' && !has_config(dir)) dir = path.posix.dirname(dir);
		if (dir === '.') continue;
		const list = groups.get(dir) ?? [];
		list.push(path.posix.relative(dir, file));
		groups.set(dir, list);
	}
	return groups;
}

/** File runs one check spends at most: about six minutes on GitHub's runner at its usual mix. */
export const RUN_BUDGET = 24;

/** Runs per file: as many as asked while the change's files fit {@link RUN_BUDGET}, never fewer
 *  than one, so a large change still finishes in minutes. */
export function runs_for(files: number, asked: number): number {
	return Math.max(1, Math.min(asked, Math.floor(RUN_BUDGET / files)));
}

export type Outcome = { test: string; failed: number; runs: number };

/** Each test that failed in at least one run, and in how many. */
export function judge(results: readonly Map<string, boolean>[]): Outcome[] {
	const failed = new Map<string, number>();
	for (const run of results)
		for (const [name, ok] of run) if (!ok) failed.set(name, (failed.get(name) ?? 0) + 1);
	return [...failed].map(([test, n]) => ({ test, failed: n, runs: results.length }));
}

/** Vitest's JSON report as test name → passed. A file that failed to load counts as one failed test. */
export function read_report(json: string): Map<string, boolean> {
	const out = new Map<string, boolean>();
	const report = JSON.parse(json) as {
		testResults?: {
			name: string;
			status?: string;
			message?: string;
			assertionResults?: { fullName: string; status: string }[];
		}[];
	};
	for (const file of report.testResults ?? []) {
		const base = path.basename(file.name);
		const tests = file.assertionResults ?? [];
		if (tests.length === 0 && file.status === 'failed') out.set(`${base} (did not load)`, false);
		for (const t of tests) {
			if (t.status === 'skipped' || t.status === 'pending' || t.status === 'todo') continue;
			out.set(`${base} › ${t.fullName}`, t.status === 'passed');
		}
	}
	return out;
}

/** A busy loop on every core, so the tests get about half the CPU they would alone, the way a shared
 *  runner starves them; stopped by the returned function. */
function load(): () => void {
	const burners: ChildProcess[] = [];
	for (let i = 0; i < availableParallelism(); i++)
		burners.push(spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' }));
	return () => {
		for (const b of burners) b.kill('SIGKILL');
	};
}

function vitest(dir: string, files: string[], seed: number, out: string): Promise<string> {
	return new Promise((resolve) => {
		const child = spawn(
			'pnpm',
			[
				'exec',
				'vitest',
				'run',
				...files,
				'--sequence.shuffle',
				`--sequence.seed=${seed}`,
				'--retry=0',
				'--passWithNoTests',
				'--reporter=dot',
				'--reporter=json',
				`--outputFile.json=${out}`
			],
			{ cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: 'true' } }
		);
		let log = '';
		child.stdout.on('data', (d: Buffer) => (log = (log + d.toString()).slice(-8000)));
		child.stderr.on('data', (d: Buffer) => (log = (log + d.toString()).slice(-8000)));
		child.on('close', () => resolve(log));
	});
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const flag = (name: string) => {
		const i = args.indexOf(name);
		return i === -1 ? undefined : args[i + 1];
	};
	const base = flag('--base') ?? 'HEAD^1';
	const asked = Number(flag('--runs') ?? 3);
	const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
	const range = base === 'HEAD^1' ? ['HEAD^1', 'HEAD'] : [`${base}...HEAD`];
	const files = flag('--files');
	const changed = files
		? files.split(',').map((f) => path.relative(root, path.resolve(f)).replaceAll('\\', '/'))
		: execFileSync('git', ['diff', '--name-only', '--diff-filter=AMR', ...range], {
				cwd: root,
				encoding: 'utf8'
			})
				.split('\n')
				.filter(Boolean);
	const groups = plan(changed, (dir) =>
		VITEST_CONFIGS.some((c) => existsSync(path.join(root, dir, c)))
	);
	const total = [...groups.values()].reduce((n, f) => n + f.length, 0);
	if (total === 0) {
		console.log('stable: no unit test file changed, nothing to repeat');
		return;
	}
	const runs = runs_for(total, asked);
	console.log(
		`stable: ${total} changed test file(s) in ${groups.size} package(s), ${runs} run(s) each, shuffled, under load`
	);
	const tmp = mkdtempSync(path.join(tmpdir(), 'og-stable-'));
	const bad: string[] = [];
	try {
		for (const [dir, files] of groups) {
			const results: Map<string, boolean>[] = [];
			const logs: string[] = [];
			for (let run = 0; run < runs; run++) {
				const seed = 1000 + run;
				const out = path.join(tmp, `${dir.replaceAll('/', '_')}-${run}.json`);
				const stop = load();
				const log = await vitest(path.join(root, dir), files, seed, out).finally(stop);
				const report = existsSync(out) ? read_report(readFileSync(out, 'utf8')) : null;
				results.push(report ?? new Map([[`${dir} (run ${run + 1} wrote no report)`, false]]));
				logs.push(log);
			}
			const ran = new Set(results.flatMap((r) => [...r.keys()]).map((k) => k.split(' ')[0]));
			for (const f of files)
				if (!ran.has(path.basename(f)))
					console.log(
						`stable: ${dir}/${f} is not run by its package's vitest config (its own job runs it), not repeated`
					);
			for (const o of judge(results)) {
				const kind = o.failed === o.runs ? 'fails every run' : 'FLAKY';
				bad.push(`${dir}: ${kind}, ${o.failed} of ${o.runs} runs: ${o.test}`);
			}
			const first = results.findIndex((r) => [...r.values()].includes(false));
			if (first !== -1) {
				console.log('');
				console.log(`--- ${dir}, run ${first + 1} (seed ${1000 + first}), last output ---`);
				console.log(logs[first]);
			}
		}
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
	if (bad.length) {
		console.error('');
		console.error(
			`stable: ${bad.length} test(s) did not pass every run. A flaky test waits on time or order it does not force: count the work, use fake timers, or wait on the event itself. Replay one run with \`vitest run <file> --sequence.shuffle --sequence.seed=<seed>\`.`
		);
		for (const b of bad) console.error(`  ${b}`);
		process.exit(1);
	}
	console.log(`stable: every changed test passed ${runs} run(s)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) await main();
