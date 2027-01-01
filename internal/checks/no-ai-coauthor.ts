#!/usr/bin/env node
/**
 * NO COMMIT NAMES CLAUDE AS A CO-AUTHOR. The owner's order: a commit message in ogygia carries no
 * `Co-Authored-By:` trailer whose name or email is Claude or Anthropic (`noreply@anthropic.com`),
 * whatever case the key is written in. A pull request is judged on every commit it adds
 * (`<base>..HEAD`), merge commits left out: a merge only brings in what the base already holds.
 *
 * Only a commit made after {@link CUTOFF} is judged. Pull requests that were open before the order
 * carry the trailer on commits they cannot rewrite without a force push, which ogygia never does.
 *
 * What it does not do: a push to a branch is not judged (only a pull request is, so the squash
 * commit a merge writes, which lists its pull request's commits, never fails after the fact), and
 * only Claude and Anthropic are named. Another assistant's trailer is not caught.
 *
 *   node internal/checks/no-ai-coauthor.ts                against $LINT_BASE, else origin/main
 *   node internal/checks/no-ai-coauthor.ts --base <rev>   against that revision
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TRAILER_RE = /^\s*co-authored-by\s*:\s*(.+?)\s*$/i;
const AI_NAME_RE = /\bclaude\b|anthropic/i;
const RECORD_END = '\x1e';
const FIELD_END = '\x1f';
/** The depths a shallow checkout is fetched to, in turn, until the pull request's commits are whole. */
const DEPTHS: readonly number[] = [50, 200, 1000];

// @why open pull requests carry the trailer on old commits and cannot rewrite them without a force push, so only commits after this pull request opened are judged (test: internal/checks/no-ai-coauthor.test.ts › a trailer from before the cutoff passes, since those commits cannot be rewritten)
export const CUTOFF: Date = new Date('2026-12-23T08:25:00Z');

/** One commit of a pull request: its hash, when it was committed, and its whole message. */
export interface Commit {
	readonly sha: string;
	readonly committed: Date;
	readonly message: string;
}

/** A commit that carries a trailer the order forbids, with each such trailer as written. */
export interface Problem {
	readonly sha: string;
	readonly subject: string;
	readonly trailers: readonly string[];
}

/** Each `Co-Authored-By:` line of `message` whose name or email names Claude or Anthropic. */
export function ai_trailers(message: string): string[] {
	const found: string[] = [];
	for (const line of message.split('\n')) {
		const trailer = TRAILER_RE.exec(line);
		if (trailer && AI_NAME_RE.test(trailer[1])) found.push(line.trim());
	}
	return found;
}

/** The commits made after `cutoff` that carry such a trailer. */
export function ai_coauthor_problems(commits: readonly Commit[], cutoff: Date): Problem[] {
	const problems: Problem[] = [];
	for (const commit of commits) {
		if (commit.committed.getTime() <= cutoff.getTime()) continue;
		const trailers = ai_trailers(commit.message);
		if (trailers.length > 0)
			problems.push({ sha: commit.sha, subject: commit.message.split('\n')[0], trailers });
	}
	return problems;
}

/** What to tell the author: which commits failed, and how to fix it without a force push. */
export function explain(problems: readonly Problem[], base: string): string {
	const rows = problems.flatMap(explain_commit);
	return [
		`${problems.length} commit(s) carry a Co-Authored-By trailer naming Claude or Anthropic:`,
		'',
		...rows,
		'',
		'No commit in ogygia carries one (AGENTS.md, "How work lands"), and this branch cannot be',
		'rewritten in place: ogygia never force pushes. Move the work to a new branch instead:',
		'',
		`  git switch -c <new-branch> ${base}`,
		'  git merge --squash <this-branch>',
		'  git commit        # a message with no Co-Authored-By trailer naming Claude or Anthropic',
		'  git push -u origin <new-branch>',
		'',
		'Then open a new pull request from <new-branch> and close this one. To keep the commits, run',
		`\`git rebase -i ${base}\` on the new branch, before its first push, and \`reword\` those commits.`
	].join('\n');
}

/** The lines that name one failed commit and its trailers. */
function explain_commit(problem: Problem): string[] {
	return [
		`  ${problem.sha.slice(0, 9)} ${problem.subject}`,
		...problem.trailers.map(indent_trailer)
	];
}

/** One trailer, indented under its commit. */
function indent_trailer(trailer: string): string {
	return `      ${trailer}`;
}

const git = (root: string, args: string[]): string =>
	execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

/** One `git log` record (hash, committer date, message) as a {@link Commit}. */
function parse_record(record: string): Commit {
	const [sha, committed, message] = record.split(FIELD_END);
	return { sha: sha.trim(), committed: new Date(committed), message };
}

/** Every commit in `base..HEAD` that is not a merge, with its committer date. */
export function commits_since(root: string, base: string): Commit[] {
	const log = git(root, [
		'log',
		'--no-merges',
		`--format=%H${FIELD_END}%cI${FIELD_END}%B${RECORD_END}`,
		`${base}..HEAD`
	]);
	return log
		.split(RECORD_END)
		.filter((r) => r.trim() !== '')
		.map(parse_record);
}

/** The commits a shallow checkout cuts off from their parents (git's `shallow` file). */
function shallow_boundary(root: string): Set<string> {
	const file = path.resolve(root, git(root, ['rev-parse', '--git-path', 'shallow']).trim());
	try {
		return new Set(readFileSync(file, 'utf8').split('\n').filter(Boolean));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
		throw error;
	}
}

/** Whether no commit in `base..HEAD` is one the checkout cut off from its parents. */
function range_is_whole(root: string, base: string): boolean {
	const boundary = shallow_boundary(root);
	return !git(root, ['rev-list', `${base}..HEAD`])
		.split('\n')
		.some((sha) => boundary.has(sha));
}

/**
 * Deepens a shallow checkout until `base..HEAD` is every commit the pull request adds: the lint
 * job checks out only the merge commit and its parents. Throws when the history cannot be had.
 */
export function deepen_until_whole(root: string, base: string): void {
	if (git(root, ['rev-parse', '--is-shallow-repository']).trim() !== 'true') return;
	const head = git(root, ['rev-parse', 'HEAD']).trim();
	for (const depth of DEPTHS) {
		if (range_is_whole(root, base)) return;
		git(root, ['fetch', '--quiet', '--no-tags', `--depth=${depth}`, 'origin', head]);
	}
	if (range_is_whole(root, base)) return;
	git(root, ['fetch', '--quiet', '--no-tags', '--unshallow', 'origin']);
	if (!range_is_whole(root, base))
		throw new Error(`the commits of ${base}..HEAD cannot be read: the checkout is cut off`);
}

/** The revision to judge against: `--base`, else `$LINT_BASE`, else `origin/main`. */
export function base_of(args: readonly string[], env: Record<string, string | undefined>): string {
	const at = args.indexOf('--base');
	if (at !== -1 && args[at + 1]) return args[at + 1];
	return env.LINT_BASE || 'origin/main';
}

/** Runs the check for this repository; returns the process exit code. */
export function run(
	root: string,
	args: readonly string[],
	env: Record<string, string | undefined>
): number {
	const event = env.GITHUB_EVENT_NAME;
	if (event !== undefined && event !== '' && event !== 'pull_request') {
		console.log(`skipped: only a pull request is judged for co-author trailers, not a ${event}`);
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
	const problems = ai_coauthor_problems(commits_since(root, base), CUTOFF);
	if (problems.length === 0) {
		console.log('no commit names Claude or Anthropic as a co-author');
		return 0;
	}
	const named = env.GITHUB_BASE_REF ? `origin/${env.GITHUB_BASE_REF}` : base;
	console.error(explain(problems, named));
	return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
	process.exit(run(ROOT, process.argv.slice(2), process.env));
