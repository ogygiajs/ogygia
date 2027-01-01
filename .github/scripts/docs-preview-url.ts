// Parses Cloudflare Workers Builds check-run output on a docs preview commit and formats the PR
// comment (docs-preview.yml).
//
//   gh api repos/<repo>/commits/<sha>/check-runs | node .github/scripts/docs-preview-url.ts
//   gh api repos/<repo>/commits/<sha>/check-runs | HEAD_SHA=<sha> BRANCH=<b> PREVIEW_SHA=<p> GITHUB_REPOSITORY=<r> node .github/scripts/docs-preview-url.ts --comment
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LABEL } from './docs-preview-current.ts';

export const MARK = '<!-- docs-preview -->';
export const WORKERS_CHECK_PREFIX = 'Workers Builds:';

const ALIAS_URL_RE = /^Preview Alias URL:\s*(https:\/\/\S+)/m;
const PREVIEW_URL_RE = /^Preview URL:\s*(https:\/\/\S+)/m;

/** The check-run fields read from GitHub's commits/<sha>/check-runs REST payload. */
export interface CheckRun {
	name: string;
	status: string;
	conclusion: string | null;
	details_url?: string | null;
	output?: {
		summary?: string | null;
	} | null;
}

/** The REST payload shape of GET repos/<repo>/commits/<sha>/check-runs. */
export interface CheckRunsResponse {
	check_runs: CheckRun[];
}

/** Parsed state of the Cloudflare Workers Builds check on a preview branch commit. */
export type PreviewResult =
	| { state: 'pending' }
	| {
			state: 'ready';
			url: string | null;
			version_url: string | null;
			details_url: string | null;
	  }
	| {
			state: 'failed';
			conclusion: string;
			details_url: string | null;
	  };

/** Extracts the Workers Builds preview status and URLs from a commit's check runs. */
export function parse_workers_check(data: CheckRunsResponse): PreviewResult {
	const runs = data.check_runs.filter((r) => r.name.startsWith(WORKERS_CHECK_PREFIX));
	const run = runs.at(-1);
	if (!run || run.status !== 'completed') return { state: 'pending' };
	const details_url = run.details_url ?? null;
	if (run.conclusion !== 'success') {
		return { state: 'failed', conclusion: run.conclusion ?? 'failure', details_url };
	}
	const summary = run.output?.summary ?? '';
	const alias_url = ALIAS_URL_RE.exec(summary)?.[1] ?? null;
	const version_url = PREVIEW_URL_RE.exec(summary)?.[1] ?? null;
	return {
		state: 'ready',
		url: alias_url ?? version_url,
		version_url,
		details_url
	};
}

/** Formats the PR preview comment for pending, ready, or failed build states. */
export function format_preview_comment(input: {
	head_sha: string;
	branch: string;
	preview_sha: string;
	repo: string;
	result: PreviewResult;
}): string {
	const sha7 = input.head_sha.slice(0, 7);
	const commit_url = `https://github.com/${input.repo}/commit/${input.preview_sha}`;
	const footer = `Each new push to this PR gets a new branch while the \`${LABEL}\` label stays on. Take the label off to stop (each build costs Cloudflare build minutes).`;

	if (input.result.state === 'pending') {
		return [
			MARK,
			`**Docs preview** for ${sha7}: building on branch \`${input.branch}\` ([commit](${commit_url})).`,
			'',
			`The preview URL will appear here once Cloudflare Workers Builds finishes. ${footer}`
		].join('\n');
	}

	const build_line = input.result.details_url
		? `- Build: [Workers Builds](${input.result.details_url})`
		: `- Build: [Workers Builds check](${commit_url})`;

	if (input.result.state === 'ready') {
		const headline = input.result.url
			? `**Docs preview** for ${sha7}: ${input.result.url}`
			: `**Docs preview** for ${sha7}: ready ([commit](${commit_url})).`;
		const lines = [
			MARK,
			headline,
			'',
			`- Branch: \`${input.branch}\` ([commit](${commit_url}))`,
			build_line
		];
		if (input.result.version_url && input.result.version_url !== input.result.url) {
			lines.push(`- Version URL: ${input.result.version_url}`);
		}
		lines.push('', footer);
		return lines.join('\n');
	}

	return [
		MARK,
		`**Docs preview** for ${sha7}: build failed (\`${input.result.conclusion}\`).`,
		'',
		`- Branch: \`${input.branch}\` ([commit](${commit_url}))`,
		build_line,
		'',
		footer
	].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const data = JSON.parse(readFileSync(0, 'utf8')) as CheckRunsResponse;
	const result = parse_workers_check(data);
	if (process.argv.includes('--state')) {
		console.log(result.state);
	} else if (process.argv.includes('--comment')) {
		const head_sha = process.env.HEAD_SHA;
		const branch = process.env.BRANCH;
		const preview_sha = process.env.PREVIEW_SHA;
		const repo = process.env.GITHUB_REPOSITORY;
		if (!head_sha || !branch || !preview_sha || !repo) {
			throw new Error('HEAD_SHA, BRANCH, PREVIEW_SHA and GITHUB_REPOSITORY must be set');
		}
		console.log(format_preview_comment({ head_sha, branch, preview_sha, repo, result }));
	} else {
		console.log(JSON.stringify(result));
	}
}
