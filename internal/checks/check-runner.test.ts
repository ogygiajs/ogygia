import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKFLOWS = path.join(ROOT, '.github/workflows');

type Step = {
	name?: string;
	id?: string;
	uses?: string;
	if?: string;
	env?: Record<string, string>;
	with?: Record<string, string>;
};
type Job = { 'runs-on'?: string; steps?: Step[] };
const E2E = parse(readFileSync(path.join(WORKFLOWS, 'e2e.yml'), 'utf8')) as {
	env: Record<string, string>;
	jobs: Record<string, Job>;
};
const check = E2E.jobs.check!;

/** The check job's runner: self-hosted (`vars.CI_RUNNER`) only for a PR from this repository. */
const RUNNER =
	"${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && vars.CI_RUNNER || 'ubuntu-latest' }}";

test("the check job runs on vars.CI_RUNNER only for a PR from this repository, never a fork's or a push, and on GitHub's runner without the variable", () => {
	assert.equal(check['runs-on'], RUNNER);
});

test('no other job in any workflow runs on vars.CI_RUNNER', () => {
	const on: string[] = [];
	for (const file of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
		const doc = parse(readFileSync(path.join(WORKFLOWS, file), 'utf8')) as {
			jobs?: Record<string, Job>;
		};
		for (const [key, job] of Object.entries(doc.jobs ?? {}))
			if (JSON.stringify(job['runs-on'] ?? '').includes('CI_RUNNER')) on.push(`${file} › ${key}`);
	}
	assert.deepEqual(on, ['e2e.yml › check']);
});

test("the plan keys check's remembered pass by the very runner the check job runs on, so a pass on one never skips the other", () => {
	const plan = E2E.jobs.plan!.steps!.find((s) => s.id === 'plan');
	assert.equal(plan?.env?.CHECK_RUNNER, RUNNER);
});

test('every cache key the check job writes or reads names the runner arch, so arm64 and x64 never share one', () => {
	const keys = (check.steps ?? [])
		.filter((s) => s.uses?.startsWith('actions/cache'))
		.map((s) => s.with?.key ?? '');
	assert.ok(keys.length >= 2, JSON.stringify(keys));
	for (const key of keys) assert.match(key, /\$\{\{ runner\.arch \}\}/, key);
});

test('a PR never writes the turbo remote cache, so a self-hosted run never hands artifacts to GitHub runners', () => {
	assert.equal(E2E.env.TURBO_REMOTE_CACHE_READ_ONLY, "${{ github.event_name != 'push' }}");
	assert.match(RUNNER, /github\.event_name == 'pull_request'/);
});

test("a self-hosted runner uses its own Playwright browsers (/opt/ms-playwright), and GitHub's runner keeps its cache", () => {
	const steps = check.steps ?? [];
	const path_step = steps.find((s) => s.if === "runner.environment == 'self-hosted'");
	assert.ok(path_step, 'a step sets the browsers path on a self-hosted runner');
	const cache = steps.find((s) => s.name === 'Playwright browser cache');
	assert.match(cache?.if ?? '', /runner\.environment != 'self-hosted'/);
});
