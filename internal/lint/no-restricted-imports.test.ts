// `no-restricted-imports` (the root .oxlintrc.json): the core server hooks must not import
// node:async_hooks (per-request cost, perf-audit P4), and Kit's private modules stay behind their
// one allowed file. Linted for real with the repository's config, on files in a temporary tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint');

/** The lines of `source`, as `rel` in a package tree, `no-restricted-imports` reports. */
function reported(rel: string, source: string): number[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-no-restricted-imports-'));
	try {
		symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
		const file = path.join(dir, rel);
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, source);
		const config = JSON.parse(readFileSync(path.join(ROOT, '.oxlintrc.json'), 'utf8')) as {
			jsPlugins?: string[];
			$schema?: string;
		};
		config.jsPlugins = [path.join(ROOT, 'internal/lint/plugin.ts')];
		delete config.$schema;
		const config_file = path.join(dir, '.oxlintrc.json');
		writeFileSync(config_file, JSON.stringify(config));
		let out = '';
		try {
			out = execFileSync(OXLINT, ['-c', config_file, '--format', 'unix', file], {
				cwd: dir,
				encoding: 'utf8'
			});
		} catch (e) {
			out = String((e as { stdout?: string }).stdout ?? '');
		}
		return [...out.matchAll(/:(\d+):\d+: .*no-restricted-imports/g)].map((m) => Number(m[1]));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('the core server hooks cannot import node:async_hooks', () => {
	assert.deepEqual(
		reported(
			'packages/core/src/hooks.ts',
			dedent`
				import { AsyncLocalStorage } from 'node:async_hooks';
				export { AsyncLocalStorage };
			`
		),
		[1]
	);
});

test('the read trace keeps its node:async_hooks import', () => {
	assert.deepEqual(
		reported(
			'packages/core/src/server/read-trace.ts',
			dedent`
				import { AsyncLocalStorage } from 'node:async_hooks';
				export { AsyncLocalStorage };
			`
		),
		[]
	);
});

test('the hooks.ts override keeps the Kit-private-import ban', () => {
	assert.deepEqual(
		reported(
			'packages/core/src/hooks.ts',
			dedent`
				import { getRequestEvent } from '@sveltejs/kit/internal/server';
				export { getRequestEvent };
			`
		),
		[1]
	);
});
