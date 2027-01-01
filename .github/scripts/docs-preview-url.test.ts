import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
	format_preview_comment,
	parse_workers_check,
	type CheckRunsResponse
} from './docs-preview-url.ts';

const SCRIPT = new URL('./docs-preview-url.ts', import.meta.url).pathname;

const SUMMARY_WITH_ALIAS = `
Build ID: [abc](https://dash.example.com/builds/abc)
Script: [docs](https://dash.example.com/docs)
Version ID: v1
Preview URL: https://v1-docs.example.workers.dev
Preview Alias URL: https://docs-preview-42-1234567-docs.example.workers.dev
`;

test('returns pending when no Workers Builds check exists or it is still running', () => {
	assert.deepEqual(parse_workers_check({ check_runs: [] }), { state: 'pending' });
	assert.deepEqual(
		parse_workers_check({
			check_runs: [{ name: 'Workers Builds: docs', status: 'in_progress', conclusion: null }]
		}),
		{ state: 'pending' }
	);
});

test('extracts alias URL, version URL and details URL on a successful build', () => {
	const data: CheckRunsResponse = {
		check_runs: [
			{
				name: 'Workers Builds: docs',
				status: 'completed',
				conclusion: 'success',
				details_url: 'https://dash.example.com/builds/abc',
				output: { summary: SUMMARY_WITH_ALIAS }
			}
		]
	};
	assert.deepEqual(parse_workers_check(data), {
		state: 'ready',
		url: 'https://docs-preview-42-1234567-docs.example.workers.dev',
		version_url: 'https://v1-docs.example.workers.dev',
		details_url: 'https://dash.example.com/builds/abc'
	});
});

test('falls back to Preview URL when Preview Alias URL is absent', () => {
	const data: CheckRunsResponse = {
		check_runs: [
			{
				name: 'Workers Builds: docs',
				status: 'completed',
				conclusion: 'success',
				details_url: 'https://dash.example.com/builds/abc',
				output: { summary: 'Preview URL: https://v1-docs.example.workers.dev\n' }
			}
		]
	};
	assert.deepEqual(parse_workers_check(data), {
		state: 'ready',
		url: 'https://v1-docs.example.workers.dev',
		version_url: 'https://v1-docs.example.workers.dev',
		details_url: 'https://dash.example.com/builds/abc'
	});
});

test('reports failure when the Workers Builds check finishes without success', () => {
	const data: CheckRunsResponse = {
		check_runs: [
			{
				name: 'Workers Builds: docs',
				status: 'completed',
				conclusion: 'failure',
				details_url: 'https://dash.example.com/builds/abc'
			}
		]
	};
	assert.deepEqual(parse_workers_check(data), {
		state: 'failed',
		conclusion: 'failure',
		details_url: 'https://dash.example.com/builds/abc'
	});
});

test('formats ready, pending and failed PR comments with the docs-preview marker', () => {
	const ready = format_preview_comment({
		head_sha: '1234567890abcdef',
		branch: 'docs-preview/42-1234567',
		preview_sha: 'fedcba0987654321',
		repo: 'ogygiajs/ogygia',
		result: {
			state: 'ready',
			url: 'https://docs-preview-42-1234567-docs.example.workers.dev',
			version_url: 'https://v1-docs.example.workers.dev',
			details_url: 'https://dash.example.com/builds/abc'
		}
	});
	assert.match(
		ready,
		/^<!-- docs-preview -->\n\*\*Docs preview\*\* for 1234567: https:\/\/docs-preview-42-1234567-docs\.example\.workers\.dev/
	);
	assert.match(ready, /Version URL: https:\/\/v1-docs\.example\.workers\.dev/);

	const failed = format_preview_comment({
		head_sha: '1234567890abcdef',
		branch: 'docs-preview/42-1234567',
		preview_sha: 'fedcba0987654321',
		repo: 'ogygiajs/ogygia',
		result: {
			state: 'failed',
			conclusion: 'failure',
			details_url: 'https://dash.example.com/builds/abc'
		}
	});
	assert.match(failed, /build failed \(`failure`\)/);
});

test('CLI prints JSON by default and the formatted comment with --comment', () => {
	const payload: CheckRunsResponse = {
		check_runs: [
			{
				name: 'Workers Builds: docs',
				status: 'completed',
				conclusion: 'success',
				details_url: 'https://dash.example.com/builds/abc',
				output: { summary: SUMMARY_WITH_ALIAS }
			}
		]
	};
	const json_run = spawnSync(process.execPath, [SCRIPT], {
		input: JSON.stringify(payload),
		encoding: 'utf8'
	});
	assert.equal(json_run.status, 0);
	assert.equal(JSON.parse(json_run.stdout).state, 'ready');

	const state_run = spawnSync(process.execPath, [SCRIPT, '--state'], {
		input: JSON.stringify(payload),
		encoding: 'utf8'
	});
	assert.equal(state_run.status, 0);
	assert.equal(state_run.stdout.trim(), 'ready');

	const comment_run = spawnSync(process.execPath, [SCRIPT, '--comment'], {
		input: JSON.stringify(payload),
		env: {
			...process.env,
			HEAD_SHA: '1234567890abcdef',
			BRANCH: 'docs-preview/42-1234567',
			PREVIEW_SHA: 'fedcba0987654321',
			GITHUB_REPOSITORY: 'ogygiajs/ogygia'
		},
		encoding: 'utf8'
	});
	assert.equal(comment_run.status, 0);
	assert.match(comment_run.stdout, /https:\/\/docs-preview-42-1234567-docs\.example\.workers\.dev/);
});
