import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKFLOWS = path.join(ROOT, '.github/workflows');

type Step = {
	name?: string;
	run?: string;
	if?: unknown;
	'continue-on-error'?: unknown;
	env?: Record<string, string>;
};
type Job = {
	needs?: unknown;
	if?: unknown;
	'continue-on-error'?: unknown;
	strategy?: unknown;
	steps?: Step[];
};

const E2E = parse(readFileSync(path.join(WORKFLOWS, 'e2e.yml'), 'utf8')) as {
	on: Record<string, Record<string, unknown> | null>;
	jobs: Record<string, Job>;
};

/** The commands the lint job must run, each whole: `|| true` or a filter tacked on fails. */
const LINT_COMMANDS: readonly string[] = [
	'node --test internal/checks/lint-job.test.ts',
	'pnpm run format:check',
	'node internal/checks/no-ai-coauthor.ts --base "$LINT_BASE"',
	'node internal/checks/new-comments.ts --base "$LINT_BASE"',
	'node internal/checks/new-waivers.ts --base "$LINT_BASE"',
	'node internal/checks/new-drift.ts --base "$LINT_BASE"',
	'node internal/checks/nul-bytes.ts',
	'node internal/checks/blocked-filenames.ts',
	'node internal/checks/changeset-length.ts',
	'node internal/checks/changeset-private.ts',
	'pnpm run lint:test',
	'pnpm run ci:test',
	'pnpm run lint'
];

/** Every run line of a job's steps, trimmed. */
const lines = (job: Job): string[] =>
	(job.steps ?? []).flatMap((s) => (s.run ?? '').split('\n').map((l) => l.trim()));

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

test('the lint job runs this guard, format, lint and every cheap repo-wide check, each command whole', () => {
	const all = lines(E2E.jobs.lint ?? {});
	for (const command of LINT_COMMANDS) assert.ok(all.includes(command), command);
});

test("the lint job's base comes from lint-base.ts, with the push's before", () => {
	const step = (E2E.jobs.lint?.steps ?? []).find((s) =>
		s.run?.includes('.github/scripts/lint-base.ts')
	);
	assert.ok(step, 'a step runs .github/scripts/lint-base.ts');
	assert.equal(step.env?.BEFORE, '${{ github.event.before }}');
	assert.equal(step.env?.EVENT, '${{ github.event_name }}');
});

test('no other job in any workflow reports a status named lint', () => {
	const named: string[] = [];
	for (const file of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
		const doc = parse(readFileSync(path.join(WORKFLOWS, file), 'utf8')) as {
			jobs?: Record<string, { name?: unknown }>;
		};
		for (const [key, job] of Object.entries(doc.jobs ?? {}))
			if ((typeof job.name === 'string' ? job.name : key) === 'lint')
				named.push(`${file} › ${key}`);
	}
	assert.deepEqual(named, ['e2e.yml › lint']);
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

test('each lint command runs in one place: the check job runs none of them', () => {
	const check = lines(E2E.jobs.check ?? {}).join('\n');
	for (const command of LINT_COMMANDS) {
		const script = command.split(' ').slice(0, 3).join(' ');
		assert.ok(!check.includes(script), script);
	}
});

test('ci ok waits on lint too', () => {
	const needs = E2E.jobs['ci-ok']?.needs;
	assert.ok(Array.isArray(needs) && needs.includes('lint'), JSON.stringify(needs));
});
