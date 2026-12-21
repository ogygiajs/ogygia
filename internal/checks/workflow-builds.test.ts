import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const WORKFLOWS = path.join(ROOT, '.github/workflows');

type Step = { name?: string; run?: string; 'working-directory'?: string };
type Job = { steps?: Step[] };
type Workflow = { jobs?: Record<string, Job> };

/** A step that builds the workspace's packages into their `dist/`. */
const builds = (step: Step): boolean => /\bbuild:lib\b|\bturbo run build\b/.test(step.run ?? '');

/** A step that runs a package's tests or scripts, which import the packages' built `dist/`. */
const runs_package_code = (step: Step): boolean =>
	step.run !== undefined &&
	(/\bvitest\b/.test(step.run) || (step['working-directory'] ?? '').startsWith('packages/'));

/** Each step of a workflow that runs package code with no earlier step of its job building it. */
function unbuilt(file: string, doc: Workflow): string[] {
	return Object.entries(doc.jobs ?? {}).flatMap(([name, job]) => {
		const steps = job.steps ?? [];
		return steps.flatMap((step, i) =>
			runs_package_code(step) && !steps.slice(0, i).some(builds)
				? [`${file} › ${name} › ${step.name ?? step.run}`]
				: []
		);
	});
}

test("every workflow step that runs a package's tests comes after a step of its job that builds the packages", () => {
	const found = readdirSync(WORKFLOWS)
		.filter((f) => /\.ya?ml$/.test(f))
		.flatMap((f) => unbuilt(f, parse(readFileSync(path.join(WORKFLOWS, f), 'utf8')) as Workflow));
	assert.deepEqual(found, []);
});

test('a package test step with no build before it is found, and one after build:lib is not', () => {
	const doc = parse(dedent`
		jobs:
		  bare:
		    steps:
		      - run: pnpm install --frozen-lockfile
		      - name: The grid
		        working-directory: packages/core
		        run: node scripts/region-grid.ts
		  built:
		    steps:
		      - run: pnpm install --frozen-lockfile
		      - run: pnpm build:lib
		      - name: The grid
		        working-directory: packages/core
		        run: node scripts/region-grid.ts
		      - run: cd packages/core && pnpm exec vitest run
		  late:
		    steps:
		      - run: pnpm exec vitest run
		      - run: pnpm turbo run build
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), [
		'w.yml › bare › The grid',
		'w.yml › late › pnpm exec vitest run'
	]);
});
