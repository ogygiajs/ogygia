/**
 * The measurement-source gate: `node internal/heisenbench/src/unmeasured.ts [--base <rev>] [--out dir]`
 * (or `pnpm bench:unmeasured`).
 *
 * Every function in packages/<pkg>/src should have something that measures it: a bench file that
 * runs it (packages/<pkg>/bench), or a unit test that calls it with inputs Heisenbench can replay. This
 * lists the functions that have neither and, with `--base`, fails on the NEW ones only: functions
 * the base commit does not have. Functions that were unmeasured before are listed, not failed.
 *
 *   1. count every bench file (Heisenbench `run`): the functions a bench runs (a bench file that
 *      writes no report, or a case that throws, fails the gate)
 *   2. list every function of packages/<pkg>/src (Heisenbench `inventory`), and the ones no bench ran
 *   3. run each package's node tests with the input recorder on (record.ts) for those functions
 *   4. replay the recorded inputs (Heisenbench `replay`): the output must come back the same
 *   5. the base commit's functions (its packages/<pkg>/src, from git, compiled by its own macros),
 *      and the gate (Heisenbench `unmeasured`), with the exemptions in
 *      internal/heisenbench/unmeasured.json
 *
 * An exemption is `{ "id": "packages/core/src/x.ts > fn", "reason": "why nothing can measure it" }`.
 * One whose id names no function any more fails the gate too, and so do two with one id (Heisenbench's
 * rule, its report's `exemptions.unmatched`). An id names a function, its place, or the call or class it
 * sits in, never a file alone.
 *
 * With `--base`, the gate runs only what can change its verdict (./scope.ts): the inventories
 * first; then the bench files whose module graph reads a changed file (one that writes no report,
 * or a case that throws, fails the gate) or runs the file of a function it checks (each new function
 * no exemption names and every contracted function); then the node tests of the packages whose
 * graph runs those files, recording those functions alone; then the gate step, always. A change the graph cannot place (the lockfile,
 * a root config) or one to a file the gate's own run loads runs everything, and so does `--full`,
 * which also lists every function that was unmeasured before (every push to main, the weekly run and
 * the workflow's manual run). Bench files and packages run side by side, as many as the machine has
 * cores (`--jobs` to say otherwise).
 *
 * `--plan-only` (with `--base`, seconds): writes the scoped run's pick, plan.json (the functions it
 * checks, the bench files and the packages it runs), and stops: nothing runs.
 *
 * `--ids-only` (seconds, run it before sending a PR): steps 2 and 5's inventories only, no bench, test
 * or replay. Fails on exemptions that name no function (./stale.ts); with `--base`, lists the new functions no exemption names
 * (each needs a bench, a replayable unit test or an exemption, or the full gate fails on it).
 * Writes to --out (default .heisenbench/unmeasured): gate.md (also the job summary in CI), gate.json
 * (every function with its sources), and what each step produced. Exit 1 when the gate fails. It
 * clears --out first only when it is new, empty or its own (it holds the gate's `.unmeasured-gate`
 * mark); any other folder is refused, untouched.
 */
import {
	execFileSync,
	spawn,
	spawnSync,
	type ChildProcess,
	type StdioOptions
} from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { scope as owner_scope, STALE, type Scope } from '@ogygia/machine';
import type { SourceInventory } from 'heisenbench/coverage';
import {
	heisenbench_cli_file,
	heisenbench_dir,
	bench_packages,
	link_heisenbench,
	REPO_ROOT
} from './heisenbench.ts';
import { gate_markdown, ids_gate, type Exemption, type GateReport } from './stale.ts';
import {
	ended_of,
	failed_cases,
	failed_cases_md,
	no_report_md,
	report_of,
	type Ended,
	type NoReport,
	type Report
} from './failed-cases.ts';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { read_ledger_file } from '../../sim/src/ledger-json.ts';
import { unmirror } from './unmirror.ts';
import { without_marked } from './marked.ts';
import { line as message_line } from './messages.ts';
import { as_run } from './macros.ts';
import {
	changed_files,
	changes_of,
	gate_closure,
	module_graph,
	plan,
	reach,
	tracked_files,
	workspace_units,
	type Reached
} from './scope.ts';

const { values } = parseArgs({
	options: {
		base: { type: 'string' },
		out: { type: 'string' },
		'no-record': { type: 'boolean' },
		'ids-only': { type: 'boolean' },
		full: { type: 'boolean' },
		'plan-only': { type: 'boolean' },
		jobs: { type: 'string' }
	}
});
const ids_only = values['ids-only'] === true;
const JOBS = Math.max(1, Number(values.jobs ?? availableParallelism()) || 1);

const PRELOAD = fileURLToPath(new URL('./preload.ts', import.meta.url));
const EXEMPT = fileURLToPath(new URL('../unmeasured.json', import.meta.url));
const SOURCE_EXT = ['.ts', '.js', '.mts', '.mjs'];

const MARK = '.unmeasured-gate';
const out = resolve(REPO_ROOT, values.out ?? '.heisenbench/unmeasured');
if (existsSync(out) && readdirSync(out).length > 0 && !existsSync(join(out, MARK))) {
	console.error(
		`[unmeasured] --out ${out} holds files the gate did not write (it has no ${MARK}), so the gate will not clear it: name a new or empty folder, or remove this one yourself`
	);
	process.exit(1);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, MARK), '');
const log = (line: string) => console.log(`[unmeasured] ${line}`);
const shown = (file: string): string => {
	const rel = relative(REPO_ROOT, file);
	return rel.startsWith('..') || isAbsolute(rel) ? file : rel;
};

const heisenbench = heisenbench_dir();
link_heisenbench(heisenbench);
const CLI = heisenbench_cli_file(heisenbench);
const BASE_COMPILE = fileURLToPath(new URL('./base-compile.ts', import.meta.url));
const node_options = `${process.env.NODE_OPTIONS ?? ''} --import=${PRELOAD}`.trim();

function heisenbench_cli(args: string[], o: { preload?: boolean } = {}): number {
	const r = spawnSync(process.execPath, ['--no-warnings', CLI, ...args], {
		cwd: REPO_ROOT,
		stdio: 'inherit',
		env: o.preload ? { ...process.env, NODE_OPTIONS: node_options } : process.env
	});
	return r.status ?? 1;
}

/** Source files of the packages (packages/<pkg>/src), relative to `root`, from git at `rev`, or
 *  (null) the working tree's: what git tracks that is still there, and what it does not track yet
 *  (a file deleted or added and not committed is the tree's, not the index's). */
function source_files(rev: string | null): string[] {
	const args = rev
		? ['ls-tree', '-r', '--name-only', rev, '--', 'packages']
		: ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'packages'];
	const files = execFileSync('git', args, {
		cwd: REPO_ROOT,
		encoding: 'utf8',
		maxBuffer: 1 << 28
	})
		.split('\n')
		.filter(
			(f) =>
				/^packages\/[^/]+\/src\//.test(f) &&
				SOURCE_EXT.some((e) => f.endsWith(e)) &&
				!f.endsWith('.d.ts')
		);
	return [...new Set(rev ? files : files.filter((f) => existsSync(join(REPO_ROOT, f))))].sort();
}

/** The package source files git sees as renamed from `rev` to the working tree: old path → new. */
function renames(rev: string): Map<string, string> {
	const out = execFileSync(
		'git',
		['diff', '--name-status', '--find-renames', '--diff-filter=R', rev, '--', 'packages'],
		{ cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }
	);
	const moved = new Map<string, string>();
	for (const line of out.split('\n')) {
		const [status, from, to] = line.split('\t');
		if (status?.startsWith('R') && from && to) moved.set(from, to);
	}
	return moved;
}

/** What a commit's macros compile reads, from git: the packages' sources and configs, the macros, and
 *  the gate's compile (./macros.ts `compile_as_run`). */
const COMPILE_PATHS = [
	':(glob)packages/*/src/**',
	':(glob)packages/*/bench/**',
	':(glob)packages/*/*.json',
	':(glob)packages/*/*.ts',
	'internal/macros',
	'internal/compilerkit',
	'internal/heisenbench/src',
	'internal/heisenbench/package.json'
];

/** Gives each workspace folder of `checkout` (another commit's files, inside this repository) this
 *  checkout's installed packages, with each link to a workspace folder pointing at `checkout`'s, so
 *  `checkout`'s code runs its own macros. A workspace folder `checkout` lacks is left out. */
function link_modules(checkout: string): void {
	const repo = realpathSync(REPO_ROOT);
	const link = (from: string, to: string): void => {
		mkdirSync(to, { recursive: true });
		for (const entry of readdirSync(from, { withFileTypes: true })) {
			if (entry.name === '.bin') continue;
			const at = join(from, entry.name);
			if (entry.isDirectory() && entry.name.startsWith('@')) {
				link(at, join(to, entry.name));
				continue;
			}
			const real = realpathSync(at);
			const rel = relative(repo, real);
			const workspace =
				!rel.startsWith('..') && !isAbsolute(rel) && rel.split(sep)[0] !== 'node_modules';
			const target = workspace ? join(checkout, rel) : real;
			if (existsSync(target)) symlinkSync(target, join(to, entry.name), 'junction');
		}
	};
	for (const unit of workspace_units(REPO_ROOT)) {
		const from = join(REPO_ROOT, unit.dir, 'node_modules');
		if (unit.dir !== '' && existsSync(from) && existsSync(join(checkout, unit.dir)))
			link(from, join(checkout, unit.dir, 'node_modules'));
	}
}

/** A process started by {@link start}. */
type Started = {
	readonly what: string;
	readonly child: ChildProcess;
	readonly ended: Promise<Ended>;
	/** What it wrote to stderr, when its stderr is piped. */
	readonly stderr: () => string;
};

/** Starts `cmd` in the repository, owned by `procs`: closing `procs` stops it (SIGTERM, then SIGKILL
 *  after 5 s), and `procs`' async close waits until it has ended. `ended` settles when it ends,
 *  however it ends. */
function start(procs: Scope, cmd: string, args: readonly string[], stdio: StdioOptions): Started {
	const child = spawn(cmd, args, { cwd: REPO_ROOT, stdio });
	const life = owner_scope();
	const err: Buffer[] = [];
	if (child.stderr) life.on(child.stderr, 'data', (chunk: Buffer) => err.push(chunk));
	const ended = new Promise<Ended>((end) => {
		life.on(child, 'close', (code: number | null, signal: NodeJS.Signals | null) => {
			life.close();
			end({ code, signal });
		});
		life.on(child, 'error', (error: Error) => {
			if (child.pid !== undefined) return;
			life.close();
			end({ code: null, signal: null, error });
		});
	});
	procs.adopt({
		async [Symbol.asyncDispose]() {
			if (child.exitCode === null && child.signalCode === null) {
				child.kill('SIGTERM');
				life.timeout(() => child.kill('SIGKILL'), 5_000);
			}
			await ended;
		}
	});
	return {
		what: [cmd, args[0]].join(' '),
		child,
		ended,
		stderr: () => Buffer.concat(err).toString()
	};
}

/** Heisenbench `inventory` of the package sources at `rev`, each compiled by `rev`'s own macros (a
 *  function's id is what that commit's build makes of it), read where they sit now (a file git sees
 *  as moved since `rev` is read at its new path, so a move is not a crop of new functions). `rev`'s
 *  macros run in a process of their own (./base-compile.ts) from a folder under .heisenbench, where
 *  this checkout's packages resolve, reading `rev`'s sources as written; what they make goes to a
 *  second copy. Every step is a process the gate owns, so SIGINT or SIGTERM stops them, removes both
 *  copies, and then ends the gate by that signal. Throws when `rev` predates the base-compiler gate,
 *  or its macros cannot compile one of its files. */
async function base_inventory_of(rev: string): Promise<string> {
	const has = (object: string): boolean =>
		spawnSync('git', ['cat-file', '-e', object], {
			cwd: REPO_ROOT,
			stdio: 'ignore'
		}).status === 0;
	if (!has(`${rev}^{commit}`)) throw new Error(`[unmeasured] --base ${rev} names no commit here`);
	for (const path of COMPILE_PATHS)
		if (!path.startsWith(':') && !has(`${rev}:${path}`))
			throw new Error(
				`[unmeasured] the base ${rev} has no ${path}: it predates the base-compiler gate, which compiles the base with its own macros (ogygia since #2155): run the gate with a later --base`
			);
	const owner = owner_scope();
	const stop: { by: NodeJS.Signals | null } = { by: null };
	try {
		mkdirSync(join(REPO_ROOT, '.heisenbench'), { recursive: true });
		const held = mkdtempSync(join(REPO_ROOT, '.heisenbench', 'base-'));
		const procs = owner.child();
		owner.adopt({
			async [Symbol.asyncDispose]() {
				await procs[Symbol.asyncDispose]();
				rmSync(held, { recursive: true, force: true });
			}
		});
		for (const signal of ['SIGINT', 'SIGTERM'] as const)
			owner.on(process, signal, () => {
				stop.by = signal;
				owner.close();
			});
		const finish = async (...runs: Started[]): Promise<void> => {
			const ends = await owner.task(() => Promise.all(runs.map((r) => r.ended)));
			if (ends === STALE) throw new Error(`[unmeasured] stopped by ${stop.by ?? 'its owner'}`);
			ends.forEach((e, i) => {
				if (e.error === undefined && e.code === 0) return;
				const how = e.error?.message ?? e.signal ?? `exit ${e.code}`;
				throw new Error(`[unmeasured] ${runs[i]!.what} failed (${how}):\n${runs[i]!.stderr()}`);
			});
		};
		const files = source_files(rev);
		const checkout = join(held, 'checkout');
		const base_root = join(held, 'files');
		const extract = (into: string, paths: readonly string[]): Started[] => {
			mkdirSync(into);
			const git = start(
				procs,
				'git',
				['archive', '--format=tar', rev, '--', ...paths],
				['ignore', 'pipe', 'pipe']
			);
			const tar = start(procs, 'tar', ['-x', '-C', into], [git.child.stdout, 'ignore', 'pipe']);
			git.child.stdout?.destroy();
			return [git, tar];
		};
		await finish(...extract(checkout, COMPILE_PATHS), ...extract(base_root, files));
		link_modules(checkout);
		const list = join(held, 'files.txt');
		const kept_out = join(held, 'kept.json');
		writeFileSync(list, `${files.join('\n')}\n`);
		const compiler = join(checkout, 'internal', 'heisenbench', 'src', 'macros.ts');
		await finish(
			start(
				procs,
				process.execPath,
				['--no-warnings', BASE_COMPILE, compiler, base_root, list, kept_out],
				['ignore', 'inherit', 'pipe']
			)
		);
		const kept = JSON.parse(readFileSync(kept_out, 'utf8')) as string[];
		if (kept.length)
			throw new Error(
				[
					`[unmeasured] ${rev}'s own macros cannot compile ${kept.length} of its file${kept.length === 1 ? '' : 's'}, so their functions' ids are not what its build made of them:`,
					...kept.map((k) => `  ${k}`),
					`Fix them on ${rev}, or run the gate with another --base`
				].join('\n')
			);
		const moved = renames(rev);
		const base_files = files.map((f) => {
			const to = moved.get(f);
			if (to === undefined) return f;
			mkdirSync(dirname(join(base_root, to)), { recursive: true });
			renameSync(join(base_root, f), join(base_root, to));
			return to;
		});
		const base_list = join(out, 'base-files.txt');
		writeFileSync(base_list, `${base_files.join('\n')}\n`);
		const base_inventory = join(out, 'base-inventory.json');
		await finish(
			start(
				procs,
				process.execPath,
				[
					'--no-warnings',
					CLI,
					'inventory',
					'--list',
					base_list,
					'--root',
					base_root,
					'--out',
					base_inventory
				],
				'inherit'
			)
		);
		drop_marked(base_inventory, base_root);
		return base_inventory;
	} finally {
		try {
			await owner[Symbol.asyncDispose]();
		} finally {
			if (stop.by !== null) process.kill(process.pid, stop.by);
		}
	}
}

/** Runs `tasks` with at most `limit` at once; resolves when every one has ended. */
async function in_parallel(tasks: readonly (() => Promise<void>)[], limit: number): Promise<void> {
	let next = 0;
	const lane = async (): Promise<void> => {
		for (let at = next++; at < tasks.length; at = next++) await tasks[at]!();
	};
	await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, lane));
}

/** `cmd args` in `cwd`, its output into `log_file`; resolves with how it ended. */
function run_logged(
	cmd: string,
	args: readonly string[],
	o: { cwd: string; env: NodeJS.ProcessEnv; log_file: string }
): Promise<Ended> {
	mkdirSync(dirname(o.log_file), { recursive: true });
	writeFileSync(o.log_file, '');
	return new Promise((done) => {
		const child = spawn(cmd, args, {
			cwd: o.cwd,
			env: o.env,
			stdio: ['ignore', 'pipe', 'pipe']
		});
		const write = (chunk: Buffer) => writeFileSync(o.log_file, chunk, { flag: 'a' });
		child.stdout.on('data', write);
		child.stderr.on('data', write);
		child.on('error', (e) => {
			writeFileSync(o.log_file, `${String(e)}\n`, { flag: 'a' });
			done({ code: null, signal: null, error: e });
		});
		child.on('close', (code, signal) => done({ code, signal }));
	});
}

/** What a bench run left: the reports the gate can read (their paths and what they say), and each
 *  bench file that left none. */
type BenchRuns = { reports: string[]; read: Report[]; missing: NoReport[] };

/** Counts `files` (bench files), side by side. */
async function run_benches(files: readonly string[]): Promise<BenchRuns> {
	const reports: ({ path: string; report: Report } | null)[] = files.map(() => null);
	const missing: (NoReport | null)[] = files.map(() => null);
	await in_parallel(
		files.map((file, i) => async () => {
			const rel = relative(REPO_ROOT, file);
			const report = join(out, 'bench', `${i}.json`);
			mkdirSync(join(out, 'bench'), { recursive: true });
			const log_file = join(out, 'logs', `bench-${i}.log`);
			const run = await run_logged(
				process.execPath,
				['--no-warnings', CLI, 'run', rel, '--root', '.', '--out', report],
				{
					cwd: REPO_ROOT,
					env: { ...process.env, NODE_OPTIONS: node_options },
					log_file
				}
			);
			const ended = ended_of(run);
			const read = report_of(
				report,
				existsSync(report) ? readFileSync(report, 'utf8') : null,
				readFileSync(log_file, 'utf8'),
				run
			);
			if ('report' in read) {
				reports[i] = { path: report, report: read.report };
				log(`bench ${rel}${run.code === 0 ? '' : ` (${ended})`}`);
				return;
			}
			missing[i] = { file: rel, ended, problem: read.problem, log: shown(log_file) };
			log(message_line('bench_no_report', missing[i]!));
		}),
		JOBS
	);
	const read = reports.filter((r) => r !== null);
	const runs = {
		reports: read.map((r) => r.path),
		read: read.map((r) => r.report),
		missing: missing.filter((m): m is NoReport => m !== null)
	};
	log(`${runs.reports.length} of ${files.length} bench files wrote a report the gate can read`);
	return runs;
}

/** Runs the node tests of `packages` (folder names), side by side, recording `targets`' functions. */
async function record_tests(
	packages: readonly string[],
	targets_file: string,
	records: string
): Promise<void> {
	const limit = Math.max(1, Math.floor(JOBS / 2));
	await in_parallel(
		packages.map((pkg) => async () => {
			const dir = join(REPO_ROOT, 'packages', pkg);
			const config = join(dir, 'vitest.config.ts');
			// node tests only: the browser project's inputs are DOM nodes, not replayable values
			const project = readFileSync(config, 'utf8').includes("name: 'node'")
				? ['--project', 'node']
				: [];
			const run = await run_logged(
				join(dir, 'node_modules', '.bin', 'vitest'),
				['run', ...project, '--reporter', 'dot'],
				{
					cwd: dir,
					env: {
						...process.env,
						HEISENBENCH_RECORD: targets_file,
						HEISENBENCH_RECORD_OUT: records
					},
					log_file: join(out, 'logs', `tests-${pkg}.log`)
				}
			);
			// A failing test still recorded what it ran; the check job is where tests fail a PR.
			log(
				`tests of ${pkg}, recorded${run.code === 0 ? '' : ` (${ended_of(run)}, recorded what ran)`}`
			);
		}),
		limit
	);
}

/** The packages with node tests (a vitest config). */
const test_packages = (): string[] =>
	readdirSync(join(REPO_ROOT, 'packages'))
		.sort()
		.filter((pkg) => existsSync(join(REPO_ROOT, 'packages', pkg, 'vitest.config.ts')));

/** `--reports` for the bench reports, or nothing when no bench ran. */
function reports_args(reports: readonly string[]): string[] {
	return reports.length ? ['--reports', reports.join(',')] : [];
}

/** The inventory of the working tree into inventory.json (with the bench reports: targets.json, the
 *  functions no bench ran); returns its path. */
function inventory_now(reports: readonly string[] | null): string {
	const list = join(out, 'files.txt');
	writeFileSync(list, `${as_run(source_files(null)).join('\n')}\n`);
	const targets = join(out, 'targets.json');
	const inventory = join(out, 'inventory.json');
	heisenbench_cli([
		'inventory',
		'--list',
		list,
		'--root',
		'.',
		'--out',
		inventory,
		...(reports ? [...reports_args(reports), '--targets', targets] : [])
	]);
	drop_marked(inventory, REPO_ROOT);
	for (const named of [inventory, ...(reports ? [targets, ...reports] : [])])
		writeFileSync(named, unmirror(readFileSync(named, 'utf8')));
	return inventory;
}

/** Takes the functions that run only while a `bug('…')` mark is on out of `inventory_file` (the
 *  files it listed are read under `root`): the build strips them, so nothing could measure them. */
function drop_marked(inventory_file: string, root: string): void {
	const inventory = JSON.parse(readFileSync(inventory_file, 'utf8')) as SourceInventory;
	const kept = without_marked(inventory, (module) => {
		const file = join(root, module);
		return existsSync(file) ? readFileSync(file, 'utf8') : null;
	});
	writeFileSync(inventory_file, `${JSON.stringify(kept, null, '\t')}\n`);
}

const exemptions = (read_ledger_file(EXEMPT) as { exempt: Exemption[] }).exempt;
const read_inventory = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as SourceInventory;

/** The gate's Markdown from its report (gate.json, Heisenbench `unmeasured`; ./stale.ts
 *  `gate_markdown`), logging each exemption that names no function, and how many there are (they
 *  fail the gate). With no report (the step failed before it wrote one), says so. */
function gate_view(scoped: boolean): { md: string; unmatched: number } {
	const at = join(out, 'gate.json');
	if (!existsSync(at)) return { md: NO_REPORT, unmatched: 0 };
	const view = gate_markdown(JSON.parse(readFileSync(at, 'utf8')) as GateReport, scoped);
	for (const e of view.unmatched) log(`exemption names no function: ${e.id}`);
	return { md: view.md, unmatched: view.unmatched.length };
}

const NO_REPORT = `${dedent`
	### Heisenbench: functions with no measurement source

	The gate step wrote no report: its error is in the log.
`}\n`;

/** The gate's lines for the bench files of `runs` that wrote no report and the cases that threw,
 *  and whether there are any (they fail the gate). */
function failures_of(runs: BenchRuns): { md: string; any: boolean } {
	const threw = failed_cases(runs.read);
	for (const c of threw) log(`bench case threw: ${c.file} › ${c.name}`);
	return {
		md: no_report_md(runs.missing) + failed_cases_md(threw),
		any: threw.length > 0 || runs.missing.length > 0
	};
}

/** The gate's exit status: 1 when its step failed, an exemption names no function, a bench file
 *  wrote no report or a case threw. */
function verdict(
	gate_status: number,
	view: { unmatched: number },
	failures: { any: boolean }
): 0 | 1 {
	return gate_status !== 0 || view.unmatched > 0 || failures.any ? 1 : 0;
}

/** Writes gate.md (and the job summary) and ends with `status`. */
function finish(md: string, status: number): never {
	writeFileSync(join(out, 'gate.md'), md);
	if (process.env.GITHUB_STEP_SUMMARY)
		writeFileSync(process.env.GITHUB_STEP_SUMMARY, md, { flag: 'a' });
	process.exit(status);
}

if (ids_only) {
	const inventory = read_inventory(inventory_now(null));
	const base = values.base ? read_inventory(await base_inventory_of(values.base)) : null;
	const g = ids_gate(inventory, base, exemptions);
	for (const e of g.unmatched) log(`exemption names no function: ${e.id}`);
	const lines = g.unmatched.length
		? [
				`**${g.unmatched.length} exemption${g.unmatched.length === 1 ? '' : 's'} naming no function any more.** Take each out of internal/heisenbench/unmeasured.json (its function was renamed, moved or deleted; a renamed one that is still unmeasured gets an exemption under its new id):`,
				'',
				...g.unmatched.map((e) => `- \`${e.id}\``)
			]
		: ['No exemption naming no function.'];
	for (const e of g.unknown)
		lines.push('', `Exemption in a file Heisenbench could not read: \`${e.id}\``);
	if (base) {
		for (const f of g.new_unmeasured) log(`new, no exemption: ${f.id}`);
		lines.push(
			'',
			...(g.new_unmeasured.length
				? [
						`**${g.new_unmeasured.length} new function${g.new_unmeasured.length === 1 ? '' : 's'} no exemption names.** Each needs a bench, a unit test whose inputs replay, or an exemption, or the full gate fails on it:`,
						'',
						...g.new_unmeasured.map((f) => `- \`${f.id}\``)
					]
				: ['No new function without an exemption.'])
		);
	}
	writeFileSync(join(out, 'gate.md'), ['', ...lines, ''].join('\n'));
	log(
		`ids only: ${g.unmatched.length} exemption(s) naming no function; see ${shown(join(out, 'gate.md'))}`
	);
	process.exit(g.unmatched.length ? 1 : 0);
}

/** The scope a `--base` run needs, or why it runs everything: the changed paths, and what every bench
 *  file and every package's tests reach. */
function scope_of(base: string):
	| { everything: string }
	| {
			changed: ReadonlySet<string>;
			benches: { file: string; reached: Reached }[];
			tests: { pkg: string; reached: Reached }[];
	  } {
	const units = workspace_units(REPO_ROOT);
	const graph = module_graph(tracked_files(REPO_ROOT), units);
	const changes = changes_of(changed_files(REPO_ROOT, base), units, gate_closure(graph));
	if (changes.everything) return { everything: changes.because };
	const files = [...graph.keys()];
	const benches = bench_packages()
		.flatMap((p) => p.files)
		.map((file) => ({
			file,
			reached: reach([relative(REPO_ROOT, file).split('\\').join('/')], graph)
		}));
	const tests = test_packages().map((pkg) => ({
		pkg,
		reached: reach(
			files.filter(
				(f) =>
					(f.startsWith(`packages/${pkg}/test/`) && /\.test\.[cm]?[jt]s$/.test(f)) ||
					f === `packages/${pkg}/vitest.config.ts`
			),
			graph
		)
	}));
	return { changed: changes.paths, benches, tests };
}

const scope = values.base && values.full !== true ? scope_of(values.base) : null;
if (scope && 'everything' in scope)
	log(`full run: ${scope.everything} changed, which the scope cannot place`);
if (values['plan-only']) {
	if (!scope) throw new Error('--plan-only needs --base (and no --full)');
	if ('everything' in scope) {
		writeFileSync(join(out, 'plan.json'), `${JSON.stringify({ everything: scope.everything })}\n`);
		process.exit(0);
	}
}

if (scope && 'benches' in scope) {
	const t0 = Date.now();
	const inventory = inventory_now(null);
	const base_inventory = await base_inventory_of(values.base!);
	const fresh = ids_gate(
		read_inventory(inventory),
		read_inventory(base_inventory),
		exemptions
	).new_unmeasured;
	for (const f of fresh) log(`new, no exemption: ${f.id}`);
	const contracts = (
		(
			JSON.parse(readFileSync(inventory, 'utf8')) as {
				contracts?: { id: string }[];
			}
		).contracts ?? []
	).map((c) => c.id);
	const picked = plan({
		changed: scope.changed,
		benches: scope.benches,
		tests: scope.tests,
		fresh: fresh.map((f) => f.id),
		contracts
	});
	log(
		`scoped: ${picked.benches.length} bench file(s); ${fresh.length} new function(s) no exemption names; ${contracts.length} contracted function(s)`
	);
	if (values['plan-only']) {
		const shown_plan = { ...picked, checked: [...picked.checked].sort() };
		writeFileSync(join(out, 'plan.json'), `${JSON.stringify(shown_plan, null, '\t')}\n`);
		process.exit(0);
	}
	const runs = await run_benches(picked.benches);
	const { reports } = runs;
	const threw = failures_of(runs);
	inventory_now(reports);
	const targets_file = join(out, 'targets.json');
	const targets = JSON.parse(readFileSync(targets_file, 'utf8')) as Record<string, string[]>;
	const only: Record<string, string[]> = {};
	for (const [file, names] of Object.entries(targets)) {
		const kept = names.filter((n) => picked.checked.has(`${file} > ${n}`));
		if (kept.length) only[file] = kept;
	}
	writeFileSync(targets_file, `${JSON.stringify(only, null, '\t')}\n`);
	const packages = Object.keys(only).length ? picked.packages : [];
	const records = join(out, 'records');
	mkdirSync(records, { recursive: true });
	if (!values['no-record'] && packages.length) await record_tests(packages, targets_file, records);
	const replay = join(out, 'replay.json');
	heisenbench_cli(['replay', '--records', records, '--root', '.', '--out', replay], {
		preload: true
	});
	const heisen_md = join(out, 'heisenbench-gate.md');
	const gate_args = [
		'unmeasured',
		'--inventory',
		inventory,
		...reports_args(reports),
		'--records',
		records,
		'--replay',
		replay,
		'--exempt',
		EXEMPT,
		'--out',
		join(out, 'gate.json'),
		'--md',
		heisen_md,
		'--base-inventory',
		base_inventory
	];
	const skipped = join(records, 'skipped.txt');
	if (existsSync(skipped)) {
		const ids = [...new Set(readFileSync(skipped, 'utf8').split('\n').filter(Boolean))].sort();
		writeFileSync(join(out, 'skipped.json'), `${JSON.stringify(ids)}\n`);
		gate_args.push('--skipped', join(out, 'skipped.json'));
	}
	const gate_status = heisenbench_cli(gate_args);
	const view = gate_view(true);
	const took = Math.round((Date.now() - t0) / 1000);
	const head = `Scoped run (${picked.benches.length} bench file${picked.benches.length === 1 ? '' : 's'}, the node tests of ${packages.length ? packages.join(', ') : 'no package'}, ${took} s). What was unmeasured before is listed by the full run (\`--full\`).\n\n`;
	finish(`${head}${view.md}${threw.md}`, verdict(gate_status, view, threw));
}

// The full run: every bench file, every package's node tests
const runs = await run_benches(bench_packages().flatMap((p) => p.files));
const { reports } = runs;
const inventory = inventory_now(reports);
const targets = join(out, 'targets.json');

const records = join(out, 'records');
mkdirSync(records, { recursive: true });
if (!values['no-record']) await record_tests(test_packages(), targets, records);

// 4. replay
const replay = join(out, 'replay.json');
heisenbench_cli(['replay', '--records', records, '--root', '.', '--out', replay], {
	preload: true
});

// 5. the base's functions, then the gate
const gate_args = [
	'unmeasured',
	'--inventory',
	inventory,
	...reports_args(reports),
	'--records',
	records,
	'--replay',
	replay,
	'--exempt',
	EXEMPT,
	'--out',
	join(out, 'gate.json'),
	'--md',
	join(out, 'heisenbench-gate.md')
];
const skipped = join(records, 'skipped.txt');
if (existsSync(skipped)) {
	const ids = [...new Set(readFileSync(skipped, 'utf8').split('\n').filter(Boolean))].sort();
	writeFileSync(join(out, 'skipped.json'), `${JSON.stringify(ids)}\n`);
	gate_args.push('--skipped', join(out, 'skipped.json'));
}
if (values.base) gate_args.push('--base-inventory', await base_inventory_of(values.base));
const gate_status = heisenbench_cli(gate_args);
const view = gate_view(false);
const threw = failures_of(runs);
finish(view.md + threw.md, verdict(gate_status, view, threw));
