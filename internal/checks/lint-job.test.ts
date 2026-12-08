import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const ROOT = path.resolve(import.meta.dirname, '../..');

type Step = { name?: string; run?: string; if?: unknown; 'continue-on-error'?: unknown };
type Job = {
	needs?: unknown;
	if?: unknown;
	'continue-on-error'?: unknown;
	strategy?: unknown;
	steps?: Step[];
};

const E2E = parse(readFileSync(path.join(ROOT, '.github/workflows/e2e.yml'), 'utf8')) as {
	on: Record<string, Record<string, unknown> | null>;
	jobs: Record<string, Job>;
};

/** The commands the lint job must run, each on every head. */
const LINT_COMMANDS: readonly RegExp[] = [
	/^pnpm run format:check$/m,
	/^pnpm run lint$/m,
	/^node internal\/checks\/new-waivers\.ts\b/m,
	/^node internal\/checks\/new-comments\.ts\b/m
];

const runs = (job: Job): string => (job.steps ?? []).map((s) => s.run ?? '').join('\n');

test('the lint job waits on no other job and nothing can skip it, so the required lint check reports on every head', () => {
	const lint = E2E.jobs.lint;
	assert.ok(lint, 'e2e.yml has a `lint` job');
	assert.equal(
		lint.needs,
		undefined,
		'lint needs nothing: a failed or skipped job before it would skip it'
	);
	assert.equal(lint.if, undefined, 'lint has no job-level if');
	assert.equal(lint['continue-on-error'], undefined);
	assert.equal(lint.strategy, undefined, 'one job, one status name');
	for (const step of lint.steps ?? []) {
		assert.equal(step.if, undefined, `step "${step.name ?? step.run}" has an if`);
		assert.equal(
			step['continue-on-error'],
			undefined,
			`step "${step.name ?? step.run}" may fail quietly`
		);
	}
});

test('the lint job runs format, lint, the new-waivers and the new-comments checks', () => {
	const all = runs(E2E.jobs.lint ?? {});
	for (const command of LINT_COMMANDS) assert.match(all, command);
});

test('lint runs on every pull request and every push to main, with no path filter to leave a head unreported', () => {
	const pr = E2E.on.pull_request ?? {};
	for (const key of ['paths', 'paths-ignore', 'branches', 'branches-ignore'])
		assert.equal(pr[key], undefined, `pull_request.${key}`);
	const push = E2E.on.push ?? {};
	assert.deepEqual(push.branches, ['main']);
	assert.equal(push.paths, undefined);
	assert.equal(push['paths-ignore'], undefined);
});

test('format and lint run in one place: the check job runs neither', () => {
	const check = runs(E2E.jobs.check ?? {});
	for (const command of LINT_COMMANDS) assert.doesNotMatch(check, command);
});

test('ci ok waits on lint too', () => {
	const needs = E2E.jobs['ci-ok']?.needs;
	assert.ok(Array.isArray(needs) && needs.includes('lint'), JSON.stringify(needs));
});
