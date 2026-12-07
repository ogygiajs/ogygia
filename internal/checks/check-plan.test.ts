import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const ROOT = path.resolve(import.meta.dirname, '../..');
const E2E = parse(readFileSync(path.join(ROOT, '.github/workflows/e2e.yml'), 'utf8')) as {
	jobs: Record<string, { steps: { name?: string; run?: string }[] }>;
};

test("check's plan asks turbo about the very task list the check step runs, so it never counts fewer", () => {
	const steps = E2E.jobs.check!.steps;
	const plan = steps.find((s) => s.name === 'Plan')?.run ?? '';
	const runs = steps.find((s) => s.name?.startsWith('Type-check (build:lib'))?.run ?? '';
	assert.match(runs, /^pnpm run check\b/);
	assert.doesNotMatch(plan, /turbo run check/, 'the plan keeps its own copy of the filters');
	assert.match(plan, /pnpm --silent run check --dry=json/);
});
