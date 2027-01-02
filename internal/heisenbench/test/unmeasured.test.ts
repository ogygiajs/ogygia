import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scope } from '@ogygia/machine';
import { REPO_ROOT } from '../src/heisenbench.ts';
import { changed_files } from '../src/scope.ts';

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
	assert.equal(run.status, 0, `the gate failed:\n${run.stdout}${run.stderr}`);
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
	assert.ok(ids.includes(`${SCHEDULER}trustedPassQueue:0~01532a > holds`));
	assert.ok(!ids.some((id) => id.startsWith(`${SCHEDULER}passQueue:`)));
	// each id names the source file, never its mirror
	assert.ok(!ids.some((id) => id.includes('.heisenbench/')));
});

test('an absolute --out outside the repository is printed as that path, never as one relative to the repository', () => {
	const out = temp_out();
	const run = gate(out, 'absolute');
	assert.equal(run.status, 0, `the gate failed:\n${run.stdout}${run.stderr}`);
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

test('a scoped run from a subdirectory picks every contracted function and the benches and packages that run their files, each bench by its absolute path', () => {
	const out = temp_out();
	const run = spawnSync(process.execPath, [GATE, '--base', 'HEAD', '--plan-only', '--out', out], {
		cwd: join(REPO_ROOT, 'internal/heisenbench'),
		encoding: 'utf8'
	});
	assert.equal(run.status, 0, `the gate failed:\n${run.stdout}${run.stderr}`);
	const plan = JSON.parse(readFileSync(join(out, 'plan.json'), 'utf8')) as {
		everything?: string;
		checked: string[];
		benches: string[];
		packages: string[];
	};
	const changed = changed_files(REPO_ROOT, 'HEAD');
	if (changed.length === 0) {
		assert.equal(
			plan.everything,
			undefined,
			`nothing changed from HEAD, but the gate runs everything: ${plan.everything}`
		);
	} else if (plan.everything !== undefined) {
		assert.ok(
			changed.includes(plan.everything),
			`the gate runs everything for ${plan.everything}, which is not a changed file`
		);
		return;
	}
	const inventory = JSON.parse(readFileSync(join(out, 'inventory.json'), 'utf8')) as {
		contracts?: { id: string }[];
	};
	const contracts = (inventory.contracts ?? []).map((c) => c.id).sort();
	assert.ok(contracts.length > 0);
	for (const id of contracts) assert.ok(plan.checked.includes(id), id);
	assert.ok(plan.benches.length > 0);
	assert.ok(plan.benches.every((b) => /\.bench\.[cm]?ts$/.test(b)));
	assert.ok(
		plan.benches.every((b) => isAbsolute(b) && existsSync(b)),
		plan.benches.join('\n')
	);
	assert.ok(plan.packages.length > 0);
});

/** A line this checkout's macros refuse (a `$dev` that marks no function). */
const REFUSED = '\n$dev();\n';

/** The base checkouts the gate holds under .heisenbench (`base-*`). */
function base_checkouts(): string[] {
	const held = join(REPO_ROOT, '.heisenbench');
	return existsSync(held) ? readdirSync(held).filter((name) => name.startsWith('base-')) : [];
}

/** A commit on top of HEAD (never checked out: the working tree and the branch stay as they are)
 *  whose files are HEAD's with `edits` applied, each `[path, (text) => text]`, and without the
 *  paths in `removed`. */
function commit_beside_head(
	edits: readonly [string, (text: string) => string][],
	removed: readonly string[] = []
): string {
	const index = join(temp_out(), 'index');
	const env = { ...process.env, GIT_INDEX_FILE: index };
	const git = (args: string[], input?: string): string =>
		execFileSync('git', args, {
			cwd: REPO_ROOT,
			env,
			input,
			encoding: 'utf8'
		}).trim();
	git(['read-tree', 'HEAD']);
	for (const [path, edit] of edits) {
		const blob = git(['hash-object', '-w', '--stdin'], edit(git(['show', `HEAD:${path}`])));
		git(['update-index', '--cacheinfo', `100644,${blob},${path}`]);
	}
	if (removed.length) git(['rm', '-r', '-q', '--cached', '--', ...removed]);
	const tree = git(['write-tree']);
	return git([
		'-c',
		'user.name=t',
		'-c',
		'user.email=t@example.com',
		'commit-tree',
		tree,
		'-p',
		'HEAD',
		'-m',
		'a base whose compiler accepts what this checkout refuses'
	]);
}

test("a base whose code this checkout's compiler refuses is compiled by the base's own compiler: its functions are not new", () => {
	const base = commit_beside_head([
		['packages/core/src/runtime/rules.ts', (text) => `${text}${REFUSED}`],
		[
			'internal/macros/src/compile.ts',
			(text) =>
				text.replace(
					'export function compile(code: string, file: string, options: CompileOptions): CompileResult | null {',
					`export function compile(code: string, file: string, options: CompileOptions): CompileResult | null {\n\tcode = code.replace(${JSON.stringify(REFUSED)}, '\\n');`
				)
		]
	]);
	const out = temp_out();
	const run = spawnSync(process.execPath, [GATE, '--ids-only', '--base', base, '--out', out], {
		cwd: REPO_ROOT,
		encoding: 'utf8'
	});
	assert.equal(run.status, 0, `the gate failed:\n${run.stdout}${run.stderr}`);
	assert.doesNotMatch(run.stdout, /new, no exemption/, run.stdout);
	assert.match(readFileSync(join(out, 'gate.md'), 'utf8'), /No new function without an exemption/);
	assert.deepEqual(base_checkouts(), [], "the base's checkout is removed");
});

test('a base its own compiler refuses fails the gate, naming the file, and its checkout is removed', () => {
	const base = commit_beside_head([
		['packages/core/src/runtime/rules.ts', (text) => `${text}${REFUSED}`]
	]);
	const run = spawnSync(
		process.execPath,
		[GATE, '--ids-only', '--base', base, '--out', temp_out()],
		{ cwd: REPO_ROOT, encoding: 'utf8' }
	);
	assert.notEqual(run.status, 0);
	assert.match(run.stderr, /own macros cannot compile 1 of its file/);
	assert.match(run.stderr, /packages\/core\/src\/runtime\/rules\.ts/);
	assert.deepEqual(base_checkouts(), [], "the base's checkout is removed");
});

test('a base older than the base-compiler gate fails it, naming the path it lacks', () => {
	const base = commit_beside_head([], ['internal/compilerkit']);
	const run = spawnSync(
		process.execPath,
		[GATE, '--ids-only', '--base', base, '--out', temp_out()],
		{ cwd: REPO_ROOT, encoding: 'utf8' }
	);
	assert.notEqual(run.status, 0);
	assert.match(
		run.stderr,
		new RegExp(`the base ${base} has no internal/compilerkit: it predates the base-compiler gate`)
	);
	assert.deepEqual(base_checkouts(), [], "the base's checkout is removed");
});

/** Runs the gate with `--base HEAD` and sends it `signal` once it reads the base's inventory (its
 *  `base-files.txt` is written); resolves with how the gate ended and whether a base checkout was
 *  held when the signal went. */
function gate_stopped_by(signal: NodeJS.Signals): Promise<{
	code: number | null;
	by: NodeJS.Signals | null;
	held: boolean;
	sent: boolean;
}> {
	const out = temp_out();
	const owner = scope();
	const child = spawn(process.execPath, [GATE, '--ids-only', '--base', 'HEAD', '--out', out], {
		cwd: REPO_ROOT,
		stdio: 'ignore'
	});
	let held = false;
	let sent = false;
	owner.every(() => {
		if (sent || !existsSync(join(out, 'base-files.txt'))) return;
		held = base_checkouts().length > 0;
		sent = child.kill(signal);
	}, 20);
	return new Promise((done) => {
		owner.on(child, 'exit', (code: number | null, by: NodeJS.Signals | null) => {
			owner.close();
			done({ code, by, held, sent });
		});
	});
}

for (const signal of ['SIGTERM', 'SIGINT'] as const)
	test(`${signal} while the gate reads the base ends the gate by ${signal}, and its base checkout is removed`, async () => {
		const ended = await gate_stopped_by(signal);
		assert.ok(ended.sent && ended.held, 'the signal went while a base checkout was held');
		assert.deepEqual({ code: ended.code, by: ended.by }, { code: null, by: signal });
		assert.deepEqual(base_checkouts(), [], "the base's checkout is removed");
	});
