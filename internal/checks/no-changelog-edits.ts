#!/usr/bin/env node
/**
 * NO HAND-EDITED CHANGELOG. A CHANGELOG.md is written by the release workflow from changesets
 * (AGENTS.md, "How work lands"), never by hand. A change whose diff touches any file named
 * CHANGELOG.md fails, unless every commit the change adds is the release workflow's version commit:
 * `chore: update versions (<branch>)` (release.yml's commit-message), its merged form with ` (#<pr>)`,
 * or the older `chore: version packages (<version>)`. A push is judged too: a hand-edit pushed to
 * main fails, while the release workflow's own push passes.
 *
 * Known limits: a branch that labels every one of its commits as the release workflow's version
 * commit is exempt; a merge commit is not read as a release commit.
 *
 *   node internal/checks/no-changelog-edits.ts                against $LINT_BASE, else origin/main
 *   node internal/checks/no-changelog-edits.ts --base <rev>   against that revision
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { base_of } from './no-ai-coauthor.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHANGELOG_RE = /(^|\/)CHANGELOG\.md$/;
const RELEASE_SUBJECT_RE =
	/^chore: (?:update versions|version packages) \([^)\n]+\)(?: \(#\d+\))?$/;

const git = (root: string, args: string[]): string =>
	execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

/** The files in `changed` that are a CHANGELOG.md, each once, sorted. */
export function hand_edited_changelogs(changed: readonly string[]): string[] {
	return [...new Set(changed.filter((file) => CHANGELOG_RE.test(file)))].sort();
}

/** Whether `subject` is the release workflow's version commit subject. */
export function is_release_commit(subject: string): boolean {
	return RELEASE_SUBJECT_RE.test(subject);
}

/** The CHANGELOG.md files the change against `base` touches, sorted. */
export function changelog_edits(root: string, base: string): string[] {
	const from = git(root, ['merge-base', base, 'HEAD']).trim();
	const changed = git(root, ['diff', '--no-renames', '--name-only', from, 'HEAD'])
		.split('\n')
		.filter(Boolean);
	return hand_edited_changelogs(changed);
}

/** Whether every non-merge commit in `base..HEAD` is a release workflow version commit. */
export function release_commits_only(root: string, base: string): boolean {
	const subjects = git(root, ['log', '--no-merges', '--format=%s', `${base}..HEAD`])
		.split('\n')
		.filter(Boolean);
	return subjects.length > 0 && subjects.every(is_release_commit);
}

/** What to tell the author: which CHANGELOG.md files were hand-edited, and what to write instead. */
export function explain(files: readonly string[]): string {
	return [
		`${files.length} CHANGELOG.md file(s) edited by hand:`,
		'',
		...files.map((file) => `  ${file}`),
		'',
		'A CHANGELOG is written by the release workflow from changesets, never by hand (AGENTS.md,',
		'"How work lands"): revert the change and add a `.changeset/*.md` line for each user-visible',
		'change instead.'
	].join('\n');
}

/** Runs the check for this repository; returns the process exit code. */
export function run(
	root: string,
	args: readonly string[],
	env: Record<string, string | undefined>
): number {
	const base = base_of(args, env);
	try {
		git(root, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
	} catch {
		console.error(
			`${base} is not a commit here, so the files the change touches cannot be listed.`
		);
		console.error('Run `git fetch origin main`, or pass the base with `--base <rev>`.');
		return 1;
	}
	const edits = changelog_edits(root, base);
	if (edits.length === 0) {
		console.log(`no CHANGELOG.md edited against ${base}`);
		return 0;
	}
	if (release_commits_only(root, base)) {
		console.log("CHANGELOG.md changes are the release workflow's version commit");
		return 0;
	}
	console.error(explain(edits));
	return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
	process.exit(run(ROOT, process.argv.slice(2), process.env));
