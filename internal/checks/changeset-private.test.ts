// The changeset-private check (./changeset-private.ts): a changeset that names only private
// workspace packages bumps nothing and blocks the release.
// Run by plain node: `node --test internal/checks/changeset-private.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import {
	changeset_packages,
	private_changeset_problems,
	private_packages
} from './changeset-private.ts';

const changeset = (lines: string, body = 'A plain change.'): string => dedent`
	---
	${lines}
	---

	${body}
`;

const temp_root = (): string => mkdtempSync(join(tmpdir(), 'changeset-private-'));

function package_file(root: string, dir: string, pkg: { name: string; private?: boolean }): void {
	mkdirSync(join(root, 'packages', dir), { recursive: true });
	writeFileSync(join(root, 'packages', dir, 'package.json'), JSON.stringify(pkg));
}

test('the package names of a changeset are read from its frontmatter, quoted or not', () => {
	const text = changeset(`'@ogygia/core': patch\n@ogygia/config: minor`);
	assert.deepEqual(changeset_packages(text), ['@ogygia/core', '@ogygia/config']);
});

test('private workspace packages are read from packages/*/package.json', () => {
	const root = temp_root();
	try {
		package_file(root, 'core', { name: '@ogygia/core' });
		package_file(root, 'config', { name: '@ogygia/config', private: true });
		package_file(root, 'tooling', { name: '@ogygia/tooling', private: true });
		assert.deepEqual([...private_packages(root)].sort(), ['@ogygia/config', '@ogygia/tooling']);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('a changeset naming only a private package is named; public, mixed and empty ones pass', () => {
	const dir = temp_root();
	try {
		const privates = new Set(['@ogygia/config', '@ogygia/tooling']);
		writeFileSync(join(dir, 'README.md'), 'Not a changeset.\n');
		writeFileSync(join(dir, 'config.json'), '{}\n');
		writeFileSync(join(dir, 'only-private.md'), changeset(`'@ogygia/config': patch`));
		writeFileSync(
			join(dir, 'two-private.md'),
			changeset(`'@ogygia/config': patch\n'@ogygia/tooling': minor`)
		);
		writeFileSync(join(dir, 'public.md'), changeset(`'@ogygia/core': patch`));
		writeFileSync(
			join(dir, 'mixed.md'),
			changeset(`'@ogygia/core': patch\n'@ogygia/config': patch`)
		);
		writeFileSync(join(dir, 'empty.md'), changeset(''));
		const problems = private_changeset_problems(dir, privates);
		assert.equal(problems.length, 2);
		assert.match(problems[0]!, /^only-private\.md: /);
		assert.match(problems[0]!, /@ogygia\/config/);
		assert.match(problems[1]!, /^two-private\.md: /);
		assert.match(problems[1]!, /@ogygia\/config/);
		assert.match(problems[1]!, /@ogygia\/tooling/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('this repository has no changeset naming only private packages', () => {
	assert.deepEqual(private_changeset_problems(), []);
});

test('the e2e lint job runs the changeset-private check', () => {
	const workflow = parse(
		readFileSync(new URL('../../.github/workflows/e2e.yml', import.meta.url), 'utf8')
	) as {
		jobs: { lint?: { steps?: { run?: string }[] } };
	};
	const steps = workflow.jobs.lint?.steps ?? [];
	const lines = steps.flatMap((s) => (s.run ?? '').split('\n').map((l) => l.trim()));
	assert.ok(lines.includes('node internal/checks/changeset-private.ts'));
});
