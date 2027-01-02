// The test-first gate (./test-first-commits.ts): a pull request's conventional `fix` commit must
// have an earlier commit that touches only test files. The git cases run in a throwaway repository.
// Run by plain node: `node --test internal/checks/test-first-commits.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
	commits_between,
	explain,
	fix_test_first_problems,
	is_fix_commit,
	is_test_file,
	run,
	type RangeCommit
} from './test-first-commits.ts';

const commit = (sha: string, subject: string, files: string[]): RangeCommit => ({
	sha,
	subject,
	files
});

/** A throwaway repository with a `main` branch holding one commit, removed by `cleanup`. */
class Repo {
	readonly dir = mkdtempSync(path.join(tmpdir(), 'test-first-commits-'));
	#count = 0;

	constructor() {
		this.git('init', '--quiet', '--initial-branch=main');
		this.git('config', 'user.name', 'A Human');
		this.git('config', 'user.email', 'human@example.com');
		this.git('config', 'commit.gpgsign', 'false');
		this.commit('the first commit', { 'README.md': '# x\n' });
	}

	git(...args: string[]): string {
		return execFileSync('git', args, { cwd: this.dir, encoding: 'utf8' });
	}

	/** A commit with `subject`, writing each file of `files`; no files adds a filler file. */
	commit(subject: string, files: Record<string, string> = {}): void {
		if (Object.keys(files).length === 0) files = { [`file-${++this.#count}.txt`]: 'x\n' };
		for (const [file, text] of Object.entries(files)) {
			mkdirSync(path.dirname(path.join(this.dir, file)), { recursive: true });
			writeFileSync(path.join(this.dir, file), text);
		}
		this.git('add', '-A');
		this.git('commit', '--quiet', '-m', subject);
	}

	cleanup(): void {
		rmSync(this.dir, { recursive: true, force: true });
	}
}

function with_repo(body: (repo: Repo) => void): void {
	const repo = new Repo();
	try {
		body(repo);
	} finally {
		repo.cleanup();
	}
}

test('a test file is a named test or a file in a package, app, internal or example test/e2e folder', () => {
	for (const file of [
		'packages/core/test/browser/a.test.ts',
		'packages/core/test/a.ts',
		'packages/core/e2e/app/src/routes/+page.svelte',
		'packages/core/src/a.test.ts',
		'internal/checks/x.test.ts',
		'.github/scripts/x.test.ts',
		'apps/docs/src/lib/a.test.ts',
		'apps/palaestra/e2e/_ctx.ts',
		'apps/svelte-dev/test/vite-hooks.ts',
		'examples/flags/a.test.ts'
	])
		assert.equal(is_test_file(file), true, file);
	for (const file of [
		'packages/core/src/a.ts',
		'packages/tooling/src/e2e/run.ts',
		'packages/core/bench/a.bench.ts',
		'packages/core/README.md',
		'docs/test/a.ts'
	])
		assert.equal(is_test_file(file), false, file);
});

test('a fix commit is a conventional fix subject, never fixup or a longer word', () => {
	for (const subject of [
		'fix: a bug',
		'fix(core): a bug',
		'fix(core)!: a bug',
		'fix!: a bug',
		'Fix: a bug'
	])
		assert.equal(is_fix_commit(subject), true, subject);
	for (const subject of [
		'feat: a thing',
		'test: a thing',
		'fixup! fix: a thing',
		'fixture: a thing',
		'fixes: a thing',
		'fix a bug',
		'chore: fix a thing'
	])
		assert.equal(is_fix_commit(subject), false, subject);
});

test('a fix commit after a commit that touches only test files passes', () => {
	const commits = [
		commit('a', 'test(core): prove the bug', ['packages/core/test/bug.test.ts']),
		commit('b', 'fix(core): fix the bug', [
			'packages/core/src/a.ts',
			'packages/core/test/bug.test.ts'
		])
	];
	assert.deepEqual(fix_test_first_problems(commits), []);
});

test('a test in the fix commit itself is not earlier, and the fix is named', () => {
	const commits = [
		commit('a', 'fix(core): fix the bug', [
			'packages/core/src/a.ts',
			'packages/core/test/bug.test.ts'
		])
	];
	assert.deepEqual(fix_test_first_problems(commits), [
		{ sha: 'a', subject: 'fix(core): fix the bug' }
	]);
});

test('a test-only commit after the fix does not count', () => {
	const commits = [
		commit('a', 'fix(core): fix the bug', ['packages/core/src/a.ts']),
		commit('b', 'test(core): prove the bug', ['packages/core/test/bug.test.ts'])
	];
	assert.deepEqual(fix_test_first_problems(commits), [
		{ sha: 'a', subject: 'fix(core): fix the bug' }
	]);
});

test('an earlier commit that also touches a non-test file is not test-only', () => {
	for (const file of [
		'packages/core/src/a.ts',
		'packages/tooling/src/e2e/run.ts',
		'packages/core/bench/a.bench.ts',
		'packages/core/README.md'
	]) {
		const commits = [
			commit('a', 'chore(core): prepare', ['packages/core/test/bug.test.ts', file]),
			commit('b', 'fix(core): fix the bug', ['packages/core/src/a.ts'])
		];
		assert.deepEqual(
			fix_test_first_problems(commits),
			[{ sha: 'b', subject: 'fix(core): fix the bug' }],
			file
		);
	}
});

test('each fix commit needs a test-only commit before it, not only the first', () => {
	const beforeAny = [
		commit('a', 'fix(core): the first bug', ['packages/core/src/a.ts']),
		commit('b', 'test(core): prove the second bug', ['packages/core/test/b.test.ts']),
		commit('c', 'fix(core): the second bug', ['packages/core/src/b.ts'])
	];
	assert.deepEqual(fix_test_first_problems(beforeAny), [
		{ sha: 'a', subject: 'fix(core): the first bug' }
	]);
	const allAfter = [
		commit('a', 'test(core): prove the bugs', ['packages/core/test/a.test.ts']),
		commit('b', 'fix(core): the first bug', ['packages/core/src/a.ts']),
		commit('c', 'fix(core): the second bug', ['packages/core/src/b.ts'])
	];
	assert.deepEqual(fix_test_first_problems(allAfter), []);
});

test('commits without a fix subject are never judged', () => {
	const commits = [
		commit('a', 'feat(core): a thing', ['packages/core/src/a.ts']),
		commit('b', 'test(core): a test', ['packages/core/test/a.test.ts']),
		commit('c', 'docs: a note', ['README.md'])
	];
	assert.deepEqual(fix_test_first_problems(commits), []);
});

test("the range is read oldest first, merge commits left out, with each commit's files", () => {
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('test(core): prove the bug', { 'packages/core/test/bug.test.ts': 'test\n' });
		repo.commit('fix(core): fix the bug', { 'packages/core/src/a.ts': 'export const a = 1;\n' });
		repo.git('switch', '--quiet', 'main');
		repo.commit('docs: main moved on', { 'README.md': '# y\n' });
		repo.git('switch', '--quiet', 'feature');
		repo.git('merge', '--quiet', '--no-ff', '-m', 'Merge main', 'main');
		assert.deepEqual(
			commits_between(repo.dir, 'main').map((c) => ({ subject: c.subject, files: c.files })),
			[
				{ subject: 'test(core): prove the bug', files: ['packages/core/test/bug.test.ts'] },
				{ subject: 'fix(core): fix the bug', files: ['packages/core/src/a.ts'] }
			]
		);
	});
});

test('run passes a test-first range, fails a fix with no earlier test-only commit, and explains both', () => {
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('test(core): prove the bug', { 'packages/core/test/bug.test.ts': 'test\n' });
		repo.commit('fix(core): fix the bug', { 'packages/core/src/a.ts': 'export const a = 1;\n' });
		assert.equal(run(repo.dir, ['--base', 'main'], {}), 0);
	});
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('fix(core): fix the bug', { 'packages/core/src/a.ts': 'export const a = 1;\n' });
		assert.equal(run(repo.dir, ['--base', 'main'], {}), 1);
		const told = explain(
			[{ sha: 'a'.repeat(40), subject: 'fix(core): fix the bug' }],
			'origin/main'
		);
		assert.match(told, /fix\(core\): fix the bug/);
		assert.match(told, /only test files/);
		assert.match(told, /fix is two commits/i);
		assert.match(told, /never force pushes/);
		assert.match(told, /git switch -c <new-branch> origin\/main/);
	});
});

test('run skips a push, saying so: only a pull request is judged', () => {
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('fix(core): fix the bug', { 'packages/core/src/a.ts': 'export const a = 1;\n' });
		assert.equal(run(repo.dir, ['--base', 'main'], { GITHUB_EVENT_NAME: 'push' }), 0);
		assert.equal(run(repo.dir, ['--base', 'main'], { GITHUB_EVENT_NAME: 'pull_request' }), 1);
	});
});

test('run says so when the base is no commit here, instead of passing over nothing', () => {
	with_repo((repo) => {
		assert.equal(run(repo.dir, ['--base', 'origin/nowhere'], {}), 1);
	});
});
