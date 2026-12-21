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

test('a test step is found however pnpm runs it: -C, --filter, pnpm test in a cd, internal/sim and apps', () => {
	const doc = parse(dedent`
		jobs:
		  dash-c:
		    steps:
		      - run: pnpm -C packages/core test
		  filter:
		    steps:
		      - run: pnpm --filter @ogygia/core test
		  plain:
		    steps:
		      - run: cd packages/core && pnpm test
		  sim:
		    steps:
		      - name: Differ
		        working-directory: internal/sim
		        run: node --experimental-vm-modules --no-warnings src/differ.ts --runs 1
		  app:
		    steps:
		      - name: Build the palaestra
		        working-directory: apps/palaestra
		        run: node node_modules/vite/bin/vite.js build
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), [
		'w.yml › dash-c › pnpm -C packages/core test',
		'w.yml › filter › pnpm --filter @ogygia/core test',
		'w.yml › plain › cd packages/core && pnpm test',
		'w.yml › sim › Differ',
		'w.yml › app › Build the palaestra'
	]);
});

test('pnpm build and pnpm run check are builds; a commented-out build and a partial build are not', () => {
	const doc = parse(dedent`
		jobs:
		  build:
		    steps:
		      - run: pnpm build
		      - working-directory: packages/core
		        run: pnpm exec vitest run
		  check:
		    steps:
		      - run: pnpm run check --concurrency=2
		      - working-directory: packages/core
		        run: pnpm exec vitest run
		  same-step:
		    steps:
		      - run: |
		          pnpm run build:lib
		          cd packages/core && pnpm exec vitest run
		  commented:
		    steps:
		      - run: |
		          # pnpm build:lib
		          echo skip # pnpm turbo run build
		      - working-directory: packages/core
		        run: pnpm exec vitest run
		  partial:
		    steps:
		      - run: pnpm turbo run build --filter=@ogygia/machine...
		      - working-directory: packages/core
		        run: pnpm exec vitest run
		  dry:
		    steps:
		      - run: pnpm --silent run check --dry=json > plan.json
		      - working-directory: packages/core
		        run: pnpm exec vitest run
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), [
		'w.yml › commented › pnpm exec vitest run',
		'w.yml › partial › pnpm exec vitest run',
		'w.yml › dry › pnpm exec vitest run'
	]);
});

test('a partial build covers a step that needs only what it built', () => {
	const doc = parse(dedent`
		jobs:
		  app:
		    steps:
		      - run: pnpm turbo run build --filter=palaestra^...
		      - working-directory: apps/palaestra
		        run: node node_modules/vite/bin/vite.js build
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), []);
});

test('a step whose code reads only source is not found: lint and check tests, git scripts', () => {
	const doc = parse(dedent`
		jobs:
		  lint:
		    steps:
		      - run: pnpm install --frozen-lockfile
		      - run: node --test internal/checks/lint-job.test.ts
		      - run: pnpm run lint:test
		      - run: pnpm run ci:test
		      - run: node internal/sim/src/steps.ts
		      - run: node internal/sim/src/failures.ts --base HEAD^1
	`) as Workflow;
	assert.deepEqual(unbuilt('w.yml', doc), []);
});
