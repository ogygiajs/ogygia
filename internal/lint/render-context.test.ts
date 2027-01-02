// `ogygia/render-context` (./plugin.ts, #2976): every `render()` from `svelte/server` in
// packages/core/src passes a `context` from server/kit-context.ts, or federated and held regions
// lose the page store. Linted for real: files in a temporary tree, the repository's plugin.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OXLINT = path.join(ROOT, 'node_modules/.bin/oxlint');

/** The lines of `target` the rule reports, over the files written at `rel` in a temporary tree. */
function reported(files: Record<string, string>, target: string): number[] {
	const dir = mkdtempSync(path.join(tmpdir(), 'og-render-context-'));
	try {
		for (const [rel, source] of Object.entries(files)) {
			const file = path.join(dir, rel);
			mkdirSync(path.dirname(file), { recursive: true });
			writeFileSync(file, source);
		}
		const config = path.join(dir, '.oxlintrc.json');
		writeFileSync(
			config,
			JSON.stringify({
				plugins: ['typescript'],
				jsPlugins: [path.join(ROOT, 'internal/lint/plugin.ts')],
				rules: { 'ogygia/render-context': 'error' }
			})
		);
		let out = '';
		try {
			out = execFileSync(OXLINT, ['-c', config, '--format', 'unix', path.join(dir, target)], {
				cwd: dir,
				encoding: 'utf8'
			});
		} catch (e) {
			out = String((e as { stdout?: string }).stdout ?? '');
		}
		return [...out.matchAll(/:(\d+):\d+: .*render-context/g)].map((m) => Number(m[1]));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const RENDERS = `import { render } from 'svelte/server';
import { render as ssr } from 'svelte/server';
import * as svelte from 'svelte/server';
import { kit_render_context } from './server/kit-context.ts';
declare const C: never;
declare const props: Record<string, unknown>;
render(C, { props });
render(C, { props, context: new Map() });
ssr(C, { props });
svelte.render(C, { props });
render(C, { props, context: kit_render_context() });
const { render: dynamic_render } = await import('svelte/server');
dynamic_render(C, { props });
`;

test('a svelte/server render() with no context, or one not from kit-context.ts, is refused', () => {
	assert.deepEqual(
		reported({ 'packages/core/src/renders.ts': RENDERS }, 'packages/core/src/renders.ts'),
		[7, 8, 9, 10, 13]
	);
});

const KIT_HELPER = `import { kit_render_context } from './kit-context.ts';
export function hole_answer_context(): Map<unknown, unknown> {
	return kit_render_context();
}
`;

const ALLOWED = `import { render as ssr } from 'svelte/server';
import { held_root_context, kit_render_context } from './server/kit-context.ts';
import { hole_answer_context } from './server/answer-context.ts';
declare const C: never;
declare const host: Map<unknown, unknown> | null;
declare const nested_context: (b: Map<unknown, unknown>) => Map<unknown, unknown>;
const with_host = (context: Map<unknown, unknown>) => context;
const base = held_root_context();
const context = nested_context(base);
ssr(C, { props: {}, context: kit_render_context() });
ssr(C, { props: {}, context: held_root_context() });
ssr(C, { props: {}, context: with_host(kit_render_context()) });
ssr(C, { props: {}, context });
ssr(C, { props: {}, context: hole_answer_context() });
ssr(C, {
	props: {},
	context: host ? nested_context(base) : held_root_context()
});
const { render: dynamic_render } = await import('svelte/server');
dynamic_render(C, { props: {}, context: kit_render_context() });
`;

test('a context from kit-context.ts is allowed directly, through a local variable, a wrapper or a helper module', () => {
	assert.deepEqual(
		reported(
			{
				'packages/core/src/server/answer-context.ts': KIT_HELPER,
				'packages/core/src/allowed.ts': ALLOWED
			},
			'packages/core/src/allowed.ts'
		),
		[]
	);
});

const NOT_KIT_HELPER = `export function other_context(): Map<unknown, unknown> {
	return new Map();
}
`;

const NOT_KIT = `import { render } from 'svelte/server';
import { other_context } from './not-kit.ts';
declare const C: never;
render(C, { props: {}, context: other_context() });
const plain = new Map();
render(C, { props: {}, context: plain });
`;

test('a context made elsewhere, or a helper module that does not use kit-context.ts, is refused', () => {
	assert.deepEqual(
		reported(
			{
				'packages/core/src/not-kit.ts': NOT_KIT_HELPER,
				'packages/core/src/bad-context.ts': NOT_KIT
			},
			'packages/core/src/bad-context.ts'
		),
		[4, 6]
	);
});

const OUTSIDE = `import { render } from 'svelte/server';
declare const C: never;
render(C, { props: {} });
`;

test('only packages/core/src is judged, and only render() from svelte/server', () => {
	assert.deepEqual(reported({ 'packages/demo/src/x.ts': OUTSIDE }, 'packages/demo/src/x.ts'), []);
	assert.deepEqual(
		reported({ 'packages/core/test/x.test.ts': OUTSIDE }, 'packages/core/test/x.test.ts'),
		[]
	);
	const other_render = `import { render } from './other.ts';
declare const C: never;
render(C, { props: {} });
`;
	assert.deepEqual(
		reported({ 'packages/core/src/x.ts': other_render }, 'packages/core/src/x.ts'),
		[]
	);
});
