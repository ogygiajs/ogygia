// The no-changelog-edits gate (./no-changelog-edits.ts): a change that touches a CHANGELOG.md by
// hand fails, and the release workflow's version commit is exempt. The git cases run in a throwaway
// repository. Run by plain node: `node --test internal/checks/no-changelog-edits.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import {
	changelog_edits,
	explain,
	hand_edited_changelogs,
	is_release_commit,
	release_commits_only,
	run
} from './no-changelog-edits.ts';

/** A throwaway repository with a `main` branch holding one commit, removed by `cleanup`. */
class Repo {
	readonly dir = mkdtempSync(path.join(tmpdir(), 'no-changelog-edits-'));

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

	/** A commit with `subject`, writing each file of `files`. */
	commit(subject: string, files: Record<string, string>): void {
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

test('a CHANGELOG.md at any path is flagged; other files and similarly named paths are not', () => {
	assert.deepEqual(
		hand_edited_changelogs([
			'CHANGELOG.md',
			'packages/core/CHANGELOG.md',
			'packages/core/CHANGELOG.md',
			'packages/core/src/changelog.ts',
			'docs/CHANGELOG.md.bak',
			'packages/core/CHANGELOG.md/note.md'
		]),
		['CHANGELOG.md', 'packages/core/CHANGELOG.md']
	);
});

test("only the release workflow's version commit is exempt", () => {
	for (const subject of [
		'chore: update versions (main)',
		'chore: update versions (main) (#2752)',
		'chore: version packages (0.14.3)'
	])
		assert.equal(is_release_commit(subject), true, subject);
	for (const subject of [
		'chore: update versions',
		'docs: update CHANGELOG',
		'fix: update versions (main)',
		'chore: update versions (main) by hand'
	])
		assert.equal(is_release_commit(subject), false, subject);
});

test('a branch that edits a CHANGELOG fails, naming the file and pointing at changesets', () => {
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('docs: write the release by hand', {
			'packages/core/CHANGELOG.md': '## 0.1.0\n'
		});
		assert.deepEqual(changelog_edits(repo.dir, 'main'), ['packages/core/CHANGELOG.md']);
		assert.equal(run(repo.dir, ['--base', 'main'], {}), 1);
		const told = explain(['packages/core/CHANGELOG.md']);
		assert.match(told, /packages\/core\/CHANGELOG\.md/);
		assert.match(told, /\.changeset\//);
		assert.match(told, /never/i);
	});
});

test('a branch that changes no CHANGELOG, only a changeset, passes', () => {
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('feat(core): add a thing', {
			'packages/core/src/a.ts': 'export const a = 1;\n',
			'.changeset/a.md': dedent`
				---
				"@ogygia/core": patch
				---

				A thing.
			`
		});
		assert.deepEqual(changelog_edits(repo.dir, 'main'), []);
		assert.equal(run(repo.dir, ['--base', 'main'], {}), 0);
	});
});

test("the release workflow's version commit passes, on a pull request and on a push", () => {
	for (const subject of [
		'chore: update versions (main)',
		'chore: update versions (main) (#2752)'
	]) {
		with_repo((repo) => {
			repo.git('switch', '--quiet', '-c', 'feature');
			repo.commit(subject, {
				'packages/core/CHANGELOG.md': '## 0.1.0\n',
				'packages/core/package.json': '{"version":"0.1.0"}\n'
			});
			assert.equal(release_commits_only(repo.dir, 'main'), true);
			assert.equal(run(repo.dir, ['--base', 'main'], { GITHUB_EVENT_NAME: 'pull_request' }), 0);
			assert.equal(run(repo.dir, ['--base', 'main'], { GITHUB_EVENT_NAME: 'push' }), 0);
		});
	}
});

test('a release commit beside a hand-edited CHANGELOG still fails', () => {
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('chore: update versions (main)', {
			'packages/core/CHANGELOG.md': '## 0.1.0\n'
		});
		repo.commit('docs: tweak the release notes', {
			'packages/core/CHANGELOG.md': dedent`
				## 0.1.0

				Tweaked.
			`
		});
		assert.equal(release_commits_only(repo.dir, 'main'), false);
		assert.equal(run(repo.dir, ['--base', 'main'], {}), 1);
	});
});

test('a CHANGELOG the base branch gained is not the branch editing it', () => {
	with_repo((repo) => {
		repo.git('switch', '--quiet', '-c', 'feature');
		repo.commit('feat(core): add a thing', { 'packages/core/src/a.ts': 'export const a = 1;\n' });
		repo.git('switch', '--quiet', 'main');
		repo.commit('chore: update versions (main)', {
			'packages/core/CHANGELOG.md': '## 0.1.0\n'
		});
		repo.git('switch', '--quiet', 'feature');
		assert.deepEqual(changelog_edits(repo.dir, 'main'), []);
		assert.equal(run(repo.dir, ['--base', 'main'], {}), 0);
	});
});

test('run says so when the base is no commit here, instead of passing over nothing', () => {
	with_repo((repo) => {
		assert.equal(run(repo.dir, ['--base', 'origin/nowhere'], {}), 1);
	});
});
