// `ogygia/console-has-code` (./plugin.ts, #2601): console.warn / console.error in package source
// prints through the messages helper or carries an ogygiajs.dev/e/<code> link.
// Linted for real: files in a temporary tree, the repository's plugin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint');

/** The lines the rule reports over `source`, written at `rel` in a temporary tree. */
function reported(rel: string, source: string): number[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-console-has-code-'));
	try {
		const file = path.join(dir, rel);
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, source);
		const config = path.join(dir, '.oxlintrc.json');
		writeFileSync(
			config,
			JSON.stringify({
				plugins: ['typescript'],
				jsPlugins: [path.join(ROOT, 'internal/lint/plugin.ts')],
				rules: { 'ogygia/console-has-code': 'error' }
			})
		);
		let out = '';
		try {
			out = execFileSync(OXLINT, ['-c', config, '--format', 'unix', file], {
				cwd: dir,
				encoding: 'utf8'
			});
		} catch (e) {
			out = String((e as { stdout?: string }).stdout ?? '');
		}
		return [...out.matchAll(/:(\d+):\d+: .*console-has-code/g)].map((m) => Number(m[1]));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('messages from the helper, a docs link, or a binding holding one are not reported', () => {
	const source = dedent`
		declare class OgygiaError extends Error {
			constructor(code: string, a?: unknown);
		}
		declare function line(code: string, a?: unknown): string;
		declare function code_line(code: string, a?: unknown): string;
		declare function code_link(code: string, a?: unknown): string;
		declare const err: unknown;
		console.error(new OgygiaError('one'), err);
		console.error(line('two'), err);
		console.warn(code_line('three'));
		console.warn(code_link('four'));
		console.warn('[ogygia] https://ogygiajs.dev/e/five');
		console.warn(\`[ogygia] https://ogygiajs.dev/e/\${'six'}\`);
		const failure = new OgygiaError('seven');
		console.error(failure, err);
		const text = line('eight');
		console.warn(text);
		console.error('%s', \`\${new OgygiaError('nine').message}\\n\${String(err)}\`, err);
	`;
	assert.deepEqual(reported('packages/demo/src/thrown.ts', source), []);
});

test('a plain console string, message or error object is reported', () => {
	const source = dedent`
		declare const err: unknown;
		console.warn('its page endpoint serves unsigned requests');
		console.error('emulate: the origin handler threw', err);
		console.error(err);
		console.warn(\`[\${'name'}] \${'message'}\`);
	`;
	assert.deepEqual(reported('packages/demo/src/plain.ts', source), [2, 3, 4, 5]);
});

test('console.log, reading console.error and assigning it are not calls to report', () => {
	const source = dedent`
		console.log('plain');
		const saved = console.error;
		console.error = (...a: unknown[]) => {
			saved(...a);
		};
	`;
	assert.deepEqual(reported('packages/demo/src/logging.ts', source), []);
});

test('a parameter shadowing a coded binding is not coded by the outer binding', () => {
	const source = dedent`
		declare class OgygiaError extends Error {
			constructor(code: string);
		}
		const failure = new OgygiaError('one');
		export function report(failure: unknown): void {
			console.error(failure);
		}
		export function ok(): void {
			console.error(failure);
		}
	`;
	assert.deepEqual(reported('packages/demo/src/shadow.ts', source), [6]);
});

test('a waiver names the rule and its reason', () => {
	const source = dedent`
		// oxlint-disable-next-line ogygia/console-has-code -- a developer-facing debug line
		console.error('debug output');
		console.error('not waived');
	`;
	assert.deepEqual(reported('packages/demo/src/waived.ts', source), [3]);
});

test('code outside package source (a test, an app, an internal tool) is not linted', () => {
	const source = `console.error('plain');\n`;
	assert.deepEqual(reported('packages/demo/test/plain.test.ts', source), []);
	assert.deepEqual(reported('apps/site/src/plain.ts', source), []);
	assert.deepEqual(reported('internal/tool/plain.ts', source), []);
});
