// Whether a docs preview run (docs-preview.yml) may push a preview: only while the pull request is
// still open, still carries the `docs-preview` label, and its head is still the commit the run was
// started for. A run re-run after a push, after the label came off or after the PR closed pushes
// nothing (its branch would outlive the removal that already ran).
//
//   gh api repos/<repo>/pulls/<n> | HEAD_SHA=<sha> node .github/scripts/docs-preview-current.ts
//
// Reads the PR (the REST API's JSON) from stdin and prints `current`, or `stale: <why>`. Exits 0
// with either answer; input it cannot read exits 1.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const LABEL = 'docs-preview';

/** The pull request fields the answer reads. */
export interface PullRequest {
	state: string;
	head: { sha: string };
	labels: { name: string }[];
}

/** `null` when a run started for `sha` may push a preview for `pr`, else why not. */
export function stale_because(pr: PullRequest, sha: string): string | null {
	if (pr.state !== 'open') return `the PR is ${pr.state}`;
	if (!pr.labels.some((l) => l.name === LABEL)) return `the PR no longer carries ${LABEL}`;
	if (pr.head.sha !== sha) return `${sha} is no longer the PR's head (${pr.head.sha} is)`;
	return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const sha = process.env.HEAD_SHA;
	if (!sha) throw new Error('HEAD_SHA is not set');
	const why = stale_because(JSON.parse(readFileSync(0, 'utf8')) as PullRequest, sha);
	console.log(why === null ? 'current' : `stale: ${why}`);
}
