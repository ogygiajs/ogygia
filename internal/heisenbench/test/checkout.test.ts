import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileLock } from '../src/file-lock.ts';

const HEISENBENCH = new URL('../src/heisenbench.ts', import.meta.url).href;
const FILE_LOCK = new URL('../src/file-lock.ts', import.meta.url).href;

/** A new temporary directory, removed when the tests end. */
function temp(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function git(cwd: string, ...args: string[]): string {
	return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** A bench repo in miniature: a pnpm workspace with packages/heisenbench and no dependencies, one commit. */
function bench_repo(): { repo: string; ref: string } {
	const repo = temp('og-bench-repo-');
	const pkg = join(repo, 'packages', 'heisenbench');
	mkdirSync(join(pkg, 'src'), { recursive: true });
	writeFileSync(join(repo, 'package.json'), '{ "name": "bench", "private": true }\n');
	writeFileSync(join(repo, 'pnpm-workspace.yaml'), "packages: ['packages/*']\n");
	writeFileSync(join(repo, '.gitignore'), 'node_modules\n');
	writeFileSync(join(pkg, 'package.json'), '{ "name": "heisenbench", "private": true }\n');
	writeFileSync(join(pkg, 'src', 'cli.ts'), '');
	execFileSync('pnpm', ['install', '--lockfile-only', '--silent'], { cwd: repo });
	git(repo, 'init', '--quiet');
	git(repo, 'add', '.');
	git(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'x');
	return { repo, ref: git(repo, 'rev-parse', 'HEAD') };
}

/** `heisenbench_checkout(cache, pin)` in its own process: its exit code and what it said (the directory last). */
function checkout_in_process(
	cache: string,
	pin: { repo: string; ref: string }
): Promise<{ code: number | null; said: string }> {
	const code = `const { heisenbench_checkout } = await import(${JSON.stringify(HEISENBENCH)});
		console.log(heisenbench_checkout(${JSON.stringify(cache)}, ${JSON.stringify(pin)}));`;
	return new Promise((done) => {
		const child = spawn(process.execPath, ['--input-type=module', '--eval', code], {
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let said = '';
		child.stdout.on('data', (d) => (said += d));
		child.stderr.on('data', (d) => (said += d));
		child.on('close', (code) => done({ code, said }));
	});
}

test('several processes preparing the same empty checkout at once all get it, none trips on a git lock', async () => {
	const pin = bench_repo();
	const cache = temp('og-bench-cache-');
	const runs = await Promise.all(Array.from({ length: 4 }, () => checkout_in_process(cache, pin)));
	for (const run of runs) assert.equal(run.code, 0, run.said);
	const dir = join(cache, 'bench', 'packages', 'heisenbench');
	for (const run of runs) assert.equal(run.said.trim().split('\n').at(-1), dir);
	assert.ok(existsSync(join(dir, 'src', 'cli.ts')));
	assert.equal(readFileSync(join(cache, 'ready'), 'utf8').trim(), pin.ref);
});

test('several processes finishing the same cloned but not checked out copy at once all get it (index.lock, #2351)', async () => {
	const pin = bench_repo();
	const cache = temp('og-bench-cache-');
	git(cache, 'clone', '--quiet', '--no-checkout', pin.repo, 'bench');
	const runs = await Promise.all(Array.from({ length: 4 }, () => checkout_in_process(cache, pin)));
	for (const run of runs) assert.equal(run.code, 0, run.said);
	assert.equal(readFileSync(join(cache, 'ready'), 'utf8').trim(), pin.ref);
});

test('a lock left by a process that died does not hold the checkout up', async () => {
	const pin = bench_repo();
	const cache = temp('og-bench-cache-');
	execFileSync(process.execPath, [
		'--input-type=module',
		'--eval',
		`const { FileLock } = await import(${JSON.stringify(FILE_LOCK)});
		new FileLock(${JSON.stringify(join(cache, 'lock'))}).acquire();`
	]);
	const run = await checkout_in_process(cache, pin);
	assert.equal(run.code, 0, run.said);
	assert.equal(readFileSync(join(cache, 'ready'), 'utf8').trim(), pin.ref);
	const lock = new FileLock(join(cache, 'lock'));
	assert.equal(lock.try_acquire(), true, 'the checkout let go of the lock');
	lock.release();
});
