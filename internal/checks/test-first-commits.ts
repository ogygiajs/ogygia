#!/usr/bin/env node
/**
 * A FIX COMMIT LANDS ITS TEST FIRST. Every bug is proved first (AGENTS.md): a fix is two commits, a
 * test that fails on the old code, then the fix. Only a pull request is judged (a push to main is
 * the squash commit, which cannot hold both, so it is skipped). In `<base>..HEAD`, every
 * conventional `fix` commit (`fix:`, `fix(scope):`, with `!` allowed) must come after an earlier
 * commit that touches only test files. The test may be in a different commit than the fix, but it
 * cannot be in the fix commit itself, after it, or share its commit with a non-test file.
 *
 * A test file is a `*.test.*`, `*.test-d.*` or `*.spec.*` file, a file under a `__tests__/` folder,
 * or any file in a package's, app's, internal tool's or example's top-level `test/` or `e2e/` folder
 * (`packages/tooling/src/e2e` is shipped source, not a top-level test folder, and is not a test
 * file). Merge commits are skipped, as in no-ai-coauthor.
 *
 *   node internal/checks/test-first-commits.ts                against $LINT_BASE, else origin/main
 *   node internal/checks/test-first-commits.ts --base <rev>   against that revision
 *
 * Known limits: a fix commit written without a conventional `fix:` subject is not judged, and a
 * commit that renames a test file to or from another kind of file touches both paths, so it is not
 * test-only.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { base_of, deepen_until_whole } from './no-ai-coauthor.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIX_SUBJECT_RE = /^fix(?:\([^)\n]+\))?!?:/i;
const TEST_FOLDER_RE =
	/^(?:packages\/[^/]+|apps\/[^/]+|internal\/[^/]+|examples\/[^/]+)\/(?:test|e2e)\//;
const TEST_NAME_RE = /(^|\/)__tests__\/|\.(?:test|test-d|spec)\.[cm]?[jt]sx?$/;

/** One commit of the pull request: its hash, subject, and the files it touches. */
export interface RangeCommit {
	readonly sha: string;
	readonly subject: string;
	readonly files: readonly string[];
}

/** A fix commit with no earlier commit that touches only test files. */
export interface Problem {
	readonly sha: string;
	readonly subject: string;
}

const git = (root: string, args: string[]): string =>
	execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

/** Whether `file` is a test file: a named test, a `__tests__/` file, or a top-level test/e2e file. */
export function is_test_file(file: string): boolean {
	return TEST_FOLDER_RE.test(file) || TEST_NAME_RE.test(file);
}

/** Whether `subject` is a conventional `fix` commit subject. */
export function is_fix_commit(subject: string): boolean {
	return FIX_SUBJECT_RE.test(subject);
}

/** Every fix commit in `commits` (oldest first) with no earlier test-only commit. */
export function fix_test_first_problems(commits: readonly RangeCommit[]): Problem[] {
	const problems: Problem[] = [];
	let saw_test_only = false;
	for (const commit of commits) {
		if (is_fix_commit(commit.subject) && !saw_test_only)
			problems.push({ sha: commit.sha, subject: commit.subject });
		if (commit.files.length > 0 && commit.files.every(is_test_file)) saw_test_only = true;
	}
	return problems;
}

/** The non-merge commits `base..HEAD`, oldest first, with the files each touches. */
export function commits_between(root: string, base: string): RangeCommit[] {
	const shas = git(root, ['rev-list', '--reverse', '--topo-order', '--no-merges', `${base}..HEAD`])
		.split('\n')
		.filter(Boolean);
	return shas.map((sha) => {
		const subject = git(root, ['show', '-s', '--format=%s', sha]).replace(/\n$/, '');
		const files = git(root, [
			'diff-tree',
			'--no-commit-id',
			'--name-only',
			'-r',
			'--no-renames',
			sha
		])
			.split('\n')
			.filter(Boolean);
		return { sha, subject, files };
	});
}

/** What to tell the author: which fix commits failed, what the rule is, and how to fix it. */
export function explain(problems: readonly Problem[], base: string): string {
	return [
		`${problems.length} fix commit(s) have no earlier commit that touches only test files:`,
		'',
		...problems.map((problem) => `  ${problem.sha.slice(0, 9)} ${problem.subject}`),
		'',
		'Every bug is proved first (AGENTS.md): a fix is two commits, a test that fails on the old',
		'code, then the fix. Put the failing test in a commit before the fix, on a new branch: ogygia',
		'never force pushes.',
		'',
		`  git switch -c <new-branch> ${base}`,
		'  # on the new branch: commit the failing test(s) first, then the fix'
	].join('\n');
}

/** Runs the check for this repository; returns the process exit code. */
export function run(
	root: string,
	args: readonly string[],
	env: Record<string, string | undefined>
): number {
	const event = env.GITHUB_EVENT_NAME;
	if (event !== undefined && event !== '' && event !== 'pull_request') {
		console.log(
			`skipped: only a pull request is judged for test-first fix commits, not a ${event}`
		);
		return 0;
	}
	const base = base_of(args, env);
	try {
		git(root, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
	} catch {
		console.error(
			`${base} is not a commit here, so the commits a pull request adds cannot be listed.`
		);
		console.error('Run `git fetch origin main`, or pass the base with `--base <rev>`.');
		return 1;
	}
	deepen_until_whole(root, base);
	const problems = fix_test_first_problems(commits_between(root, base));
	if (problems.length === 0) {
		console.log('every fix commit has an earlier commit that touches only test files');
		return 0;
	}
	const named = env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : base;
	console.error(explain(problems, named));
	return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
	process.exit(run(ROOT, process.argv.slice(2), process.env));
