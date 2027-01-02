// The blocked-filenames check (./blocked-filenames.ts): an ad-blocker trigger word in a
// browser-shipped source path or chunk naming template is named by its word; a source outside the
// client graph, a safe basename and a type-only import are not.
// Run by plain node: `node --test internal/checks/blocked-filenames.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import { blocked_words_in, find_blocked_filenames } from './blocked-filenames.ts';

function with_repo(files: Record<string, string>, run: (root: string) => void): void {
	const root = mkdtempSync(join(tmpdir(), 'blocked-filenames-'));
	try {
		for (const [file, text] of Object.entries(files)) {
			mkdirSync(dirname(join(root, file)), { recursive: true });
			writeFileSync(join(root, file), text);
		}
		execFileSync('git', ['init', '-q'], { cwd: root });
		execFileSync('git', ['add', '-A'], { cwd: root });
		run(root);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

test('trigger words match whole tokens, case-insensitively and across camelCase and separators', () => {
	const by_code_unit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
	assert.deepEqual(blocked_words_in('packages/core/src/runtime/fingerprint.ts'), ['fingerprint']);
	assert.deepEqual(blocked_words_in('packages/core/src/runtime/tracking-id.ts'), ['tracking']);
	assert.deepEqual(blocked_words_in('packages/core/src/runtime/Beacon.svelte'), ['beacon']);
	assert.deepEqual(
		blocked_words_in('packages/core/src/runtime/TrackPixel.svelte').sort(by_code_unit),
		['pixel', 'track']
	);
});

test('a longer word that merely contains a trigger is not a match', () => {
	assert.deepEqual(blocked_words_in('packages/core/src/runtime/downloads.ts'), []);
	assert.deepEqual(blocked_words_in('packages/devtools/src/profiler/ui/UploadForm.svelte'), []);
	assert.deepEqual(blocked_words_in('packages/content/src/collection-base.ts'), []);
});

test('a client runtime source with a blocked name is named', () => {
	with_repo({ 'packages/core/src/runtime/beacon.ts': 'export const a = 1;\n' }, (root) => {
		assert.deepEqual(find_blocked_filenames(root), ['packages/core/src/runtime/beacon.ts: beacon']);
	});
});

test('a source imported by the client runtime is checked, but a server-only file beside it is not', () => {
	with_repo(
		{
			'packages/core/src/runtime/core.ts': dedent`
				import { x } from '../tracker.ts';
				export { x };
			`,
			'packages/core/src/tracker.ts': 'export const x = 1;\n',
			'packages/core/src/server/fingerprint.ts': 'export const y = 2;\n'
		},
		(root) => {
			assert.deepEqual(find_blocked_filenames(root), ['packages/core/src/tracker.ts: tracker']);
		}
	);
});

test('a shipped component name is checked, and a type-only import does not pull a file into the client graph', () => {
	with_repo(
		{
			'packages/content/src/Tracker.svelte': '<p>hi</p>\n',
			'packages/core/src/runtime/core.ts': dedent`
				import type { X } from '../analytics.ts';
				export const a = 1;
			`,
			'packages/core/src/analytics.ts': 'export type X = number;\n'
		},
		(root) => {
			assert.deepEqual(find_blocked_filenames(root), [
				'packages/content/src/Tracker.svelte: tracker'
			]);
		}
	);
});

test('a blocked word in a compiler chunk naming template or constant is named', () => {
	with_repo(
		{
			'packages/compiler/src/driver.ts': "const RUNTIME_ENTRY_NAME = 'og-beacon';\n",
			'packages/compiler/src/vite/index.ts':
				"export const output = { chunkFileNames: '[name]-analytics-[hash].js' };\n"
		},
		(root) => {
			assert.deepEqual(find_blocked_filenames(root), [
				'packages/compiler/src/driver.ts: beacon',
				'packages/compiler/src/vite/index.ts: analytics'
			]);
		}
	);
});

test('safe chunk naming sources have no finding', () => {
	with_repo(
		{
			'packages/compiler/src/driver.ts': dedent`
				const RUNTIME_ENTRY_NAME = 'og-runtime';
				export const p = \`_app/immutable/[name].[hash].js\`;
			`,
			'packages/compiler/src/region/transform.ts': "export const STABLE_NAME_DIR = 'ogygia';\n"
		},
		(root) => {
			assert.deepEqual(find_blocked_filenames(root), []);
		}
	);
});

test("this repository's browser-shipped paths and chunk naming use no ad-blocker trigger word", () => {
	assert.deepEqual(find_blocked_filenames(), []);
});
