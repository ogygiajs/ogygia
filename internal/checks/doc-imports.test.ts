// The documented import check (./doc-imports.ts). Run by plain node:
// `node --test internal/checks/doc-imports.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedent } from '../../packages/core/src/contract/dedent.ts';
import { check_text, find_broken, samples, workspace } from './doc-imports.ts';

const pkgs = workspace();

const problems = (file: string, text: string): string[] =>
	check_text(file, text, pkgs).map((b) => `${b.line} ${b.spec}: ${b.problem}`);

test('a JSDoc sample is read through its star prefixes, over several lines', () => {
	const text = dedent`
		/**
		 * import {
		 *   span,
		 *   tag as t
		 * } from '@ogygia/devtools/profiler';
		 */
	`;
	assert.deepEqual(samples(text), [
		{ line: 2, spec: '@ogygia/devtools/profiler', names: ['span', 'tag'] }
	]);
});

test("the profiler's span API resolves at its documented path, values and types", () => {
	const text = dedent`
		/**
		 * import { span, tag, instrument } from '@ogygia/devtools/profiler';
		 * import type { SpanAttrs, SpanHandle } from '@ogygia/devtools/profiler';
		 */
		export {};
	`;
	assert.deepEqual(problems('x.ts', text), []);
});

test('a subpath the package does not export is named', () => {
	assert.deepEqual(problems('x.md', "import { span } from 'ogygia/profiler';"), [
		'1 ogygia/profiler: ogygia has no export "./profiler"'
	]);
});

test('a name the entry does not export is named, with the module it looked in', () => {
	const text = "import { span, spanx } from '@ogygia/devtools/profiler';";
	assert.deepEqual(problems('x.md', text), [
		'1 @ogygia/devtools/profiler: packages/devtools/src/profiler/span.ts does not export spanx'
	]);
});

test("a package that is not the workspace's own is not checked", () => {
	assert.deepEqual(problems('x.md', "import { nope } from '@sveltejs/kit/hooks';\n"), []);
});

test("a code file's own imports are left to the type checker: only its comments are read", () => {
	assert.deepEqual(problems('x.ts', "import { nope } from 'ogygia/profiler';\n"), []);
});

test('every documented import in the repository resolves', () => {
	assert.deepEqual(
		find_broken().map((b) => `${b.file}:${b.line} '${b.spec}': ${b.problem}`),
		[]
	);
});
