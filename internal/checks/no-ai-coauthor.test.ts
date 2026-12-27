// The no-ai-coauthor gate (./no-ai-coauthor.ts): a commit after the cutoff that names Claude or
// Anthropic as a co-author fails, and nothing else does. The git cases run in a throwaway
// repository. Run by plain node: `node --test internal/checks/no-ai-coauthor.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
	CUTOFF,
	ai_coauthor_problems,
	ai_trailers,
	base_of,
	commits_since,
	deepen_until_whole,
	explain,
	run
} from './no-ai-coauthor.ts';

const BEFORE = new Date(CUTOFF.getTime() - 86_400_000).toISOString();
const AFTER = new Date(CUTOFF.getTime() + 86_400_000).toISOString();
const TRAILER = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';

/** A commit message: `subject`, a blank line, and `line` below it. */
function message(subject: string, line: string): string {
	return [subject, '', line].join('\n');
}

/** A throwaway repository with a `main` branch holding one commit, removed by `cleanup`. */
class Repo {
	readonly dir = mkdtempSync(path.join(tmpdir(), 'no-ai-coauthor-'));
	#count = 0;

	constructor() {
		this.git('init', '--quiet', '--initial-branch=main');
		this.git('config', 'user.name', 'A Human');
		this.git('config', 'user.email', 'human@example.com');
		this.git('config', 'commit.gpgsign', 'false');
		this.commit('the first commit', BEFORE);
	}

	git(...args: string[]): string {
		return execFileSync('git', args, { cwd: this.dir, encoding: 'utf8' });
	}

	/** A commit with `message`, committed at `date`. */
	commit(message: string, date: string): void {
		const file = `file-${++this.#count}.txt`;
		writeFileSync(path.join(this.dir, file), `${file}\n`);
		this.git('add', file);
		execFileSync('git', ['commit', '--quiet', '-m', message], {
			cwd: this.dir,
			env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
		});
	}

	/** The pull request's problems against `base`, as the gate reports them. */
	subjects(base: string): string[] {
		return ai_coauthor_problems(commits_since(this.dir, base), CUTOFF).map((p) => p.subject);
	}

	cleanup(): void {
		rmSync(this.dir, { recursive: true, force: true });
	}
}

/** Runs `body` with a fresh repository, removing it after. */
async function with_repo(body: (repo: Repo) => void | Promise<void>): Promise<void> {
	const repo = new Repo();
	try {
		await body(repo);
	} finally {
		repo.cleanup();
	}
}

test('a commit after the cutoff with a Claude Co-Authored-By trailer fails, and names the commit', () =>
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit(message('fix a thing', TRAILER), AFTER);
		assert.deepEqual(repo.subjects('main'), ['fix a thing']);
		const [problem] = ai_coauthor_problems(commits_since(repo.dir, 'main'), CUTOFF);
		const told = explain([problem], 'origin/main');
		assert.match(told, /fix a thing/);
		assert.match(told, new RegExp(problem.sha.slice(0, 9)));
		assert.match(told, /Co-Authored-By: Claude Opus 5\.5/);
		assert.match(told, /git switch -c <new-branch> origin\/main/);
		assert.match(told, /never force pushes/);
	}));

test('the trailer fails whatever its case, and whether the name or only the email names Claude', () => {
	for (const line of [
		'co-authored-by: Claude <noreply@anthropic.com>',
		'CO-AUTHORED-BY: CLAUDE <x@example.com>',
		'Co-authored-by: Assistant <noreply@anthropic.com>',
		'Co-Authored-By: Claude Code <claude@example.com>'
	])
		assert.equal(ai_trailers(message('subject', line)).length, 1, line);
});

test('a trailer from before the cutoff passes, since those commits cannot be rewritten', () =>
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit(message('an old commit', TRAILER), BEFORE);
		assert.deepEqual(repo.subjects('main'), []);
	}));

test('a clean message passes, and so does one that only mentions Claude in its text', () =>
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('fix a thing', AFTER);
		repo.commit(
			message('say why', 'The docs mention Claude and Anthropic, with no trailer.'),
			AFTER
		);
		assert.deepEqual(repo.subjects('main'), []);
	}));

test('a human co-author passes', () =>
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit(
			message('pair on a thing', 'Co-Authored-By: Ada Lovelace <ada@example.com>'),
			AFTER
		);
		assert.deepEqual(repo.subjects('main'), []);
	}));

test('a merge from main is skipped, and so is every commit it brings in from main', () =>
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('the feature', AFTER);
		repo.git('switch', '--quiet', 'main');
		repo.commit(message('main moved on', TRAILER), AFTER);
		repo.git('switch', '--quiet', 'feature');
		const date = AFTER;
		execFileSync(
			'git',
			['merge', '--quiet', '--no-ff', '-m', message('Merge main', TRAILER), 'main'],
			{
				cwd: repo.dir,
				env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
			}
		);
		assert.deepEqual(repo.subjects('main'), []);
		assert.equal(commits_since(repo.dir, 'main').length, 1, 'only the feature commit is judged');
	}));

test('the failure names every commit that failed, and a clean one beside it is not named', () =>
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit(message('first', TRAILER), AFTER);
		repo.commit('clean', AFTER);
		repo.commit(message('third', TRAILER), AFTER);
		assert.deepEqual(repo.subjects('main').sort(), ['first', 'third']);
	}));

test('run fails with the explanation on a planted commit, and passes without it', () =>
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('fine', AFTER);
		assert.equal(run(repo.dir, ['--base', 'main'], {}), 0);
		repo.commit(message('planted', TRAILER), AFTER);
		assert.equal(run(repo.dir, ['--base', 'main'], {}), 1);
	}));

test('run says so when the base is no commit here, instead of passing over nothing', () =>
	with_repo((repo) => {
		assert.equal(run(repo.dir, ['--base', 'origin/nowhere'], {}), 1);
	}));

test('run skips a push, saying so: only a pull request is judged', () =>
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit(message('planted', TRAILER), AFTER);
		assert.equal(run(repo.dir, ['--base', 'main'], { GITHUB_EVENT_NAME: 'push' }), 0);
		assert.equal(run(repo.dir, ['--base', 'main'], { GITHUB_EVENT_NAME: 'pull_request' }), 1);
	}));

test('the base is --base, else $LINT_BASE, else origin/main', () => {
	assert.equal(base_of(['--base', 'abc'], { LINT_BASE: 'def' }), 'abc');
	assert.equal(base_of([], { LINT_BASE: 'def' }), 'def');
	assert.equal(base_of([], {}), 'origin/main');
});

test("a shallow checkout is deepened until the pull request's commits are all in it", () =>
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		for (let i = 0; i < 4; i++) repo.commit(`step ${i}`, AFTER);
		repo.commit(message('planted', TRAILER), AFTER);
		repo.git('switch', '--quiet', 'main');
		const clone = mkdtempSync(path.join(tmpdir(), 'no-ai-coauthor-clone-'));
		try {
			execFileSync(
				'git',
				[
					'clone',
					'--quiet',
					'--depth=1',
					'--no-local',
					'--branch=feature',
					`file://${repo.dir}`,
					clone
				],
				{ stdio: 'ignore' }
			);
			execFileSync('git', ['fetch', '--quiet', '--depth=1', 'origin', 'main:main'], { cwd: clone });
			assert.equal(commits_since(clone, 'main').length, 1, 'the clone sees one commit, cut off');
			deepen_until_whole(clone, 'main');
			assert.equal(commits_since(clone, 'main').length, 5);
			assert.equal(run(clone, ['--base', 'main'], {}), 1);
		} finally {
			rmSync(clone, { recursive: true, force: true });
		}
	}));
