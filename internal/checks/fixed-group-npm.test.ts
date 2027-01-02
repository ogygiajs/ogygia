// The fixed-group npm check (./fixed-group-npm.ts): every public package in the changesets fixed
// group must be on npm before the release can publish them together.
// Run by plain node: `node --test internal/checks/fixed-group-npm.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixed_public_packages, missing_on_npm } from './fixed-group-npm.ts';

function workspace(
	root: string,
	fixed: string[][],
	packages: { dir: string; name: string; private?: boolean }[]
): void {
	mkdirSync(join(root, '.changeset'), { recursive: true });
	writeFileSync(join(root, '.changeset/config.json'), JSON.stringify({ fixed }));
	for (const pkg of packages) {
		mkdirSync(join(root, 'packages', pkg.dir), { recursive: true });
		writeFileSync(
			join(root, 'packages', pkg.dir, 'package.json'),
			JSON.stringify({ name: pkg.name, private: pkg.private })
		);
	}
}

test('the fixed group keeps its public packages, omitting private workspace packages', () => {
	const root = mkdtempSync(join(tmpdir(), 'fixed-group-npm-'));
	try {
		workspace(
			root,
			[['@x/a', '@x/b', '@x/private', '@x/unknown']],
			[
				{ dir: 'a', name: '@x/a' },
				{ dir: 'b', name: '@x/b' },
				{ dir: 'private', name: '@x/private', private: true }
			]
		);
		assert.deepEqual(fixed_public_packages(root), ['@x/a', '@x/b', '@x/unknown']);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('npm 404s are named as missing, present ones pass, and any other answer fails', async () => {
	const answers: Record<string, number> = { '@x/a': 200, '@x/b': 404 };
	assert.deepEqual(
		await missing_on_npm(['@x/a', '@x/b'], async (name) => answers[name]!),
		['@x/b']
	);
	await assert.rejects(
		() => missing_on_npm(['@x/a'], async () => 500),
		/npm registry answered 500 for @x\/a/
	);
});

test('this repository fixes a public group whose packages are all read from the config', () => {
	const names = fixed_public_packages();
	assert.ok(names.includes('ogygia'));
	assert.ok(names.includes('@ogygia/core'));
	assert.ok(!names.includes('@ogygia/config'));
});

test('the release publish job runs the fixed-group npm check before publishing', () => {
	const workflow = readFileSync(
		new URL('../../.github/workflows/release.yml', import.meta.url),
		'utf8'
	);
	const at = workflow.indexOf('node internal/checks/fixed-group-npm.ts');
	assert.ok(at >= 0, 'release.yml runs node internal/checks/fixed-group-npm.ts');
	const publish = workflow.indexOf('Publish to npm');
	assert.ok(publish >= 0);
	assert.ok(at < publish, 'the check runs before the publish step');
});
