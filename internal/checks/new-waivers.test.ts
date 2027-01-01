// The new-waivers gate (./new-waivers.ts): which comments are waivers without a reason, that only
// comments count (never a string or prose that names a directive), and that only the lines a change
// adds are judged. Run by plain node: `node --test internal/checks/new-waivers.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { comments_of, new_waiver_problems, waiver_problem } from './new-waivers.ts';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

/** The problems the gate finds in one file's comments. */
const problems_in = (file: string, text: string) =>
	comments_of(file, text).flatMap((c) => {
		const p = waiver_problem(c.text);
		return p === null ? [] : [`${c.line}: ${p}`];
	});

test('a waiver comment with no reason is named; one with a reason, or no waiver, is not', () => {
	for (const bare of [
		' @ts-expect-error',
		' @ts-expect-error  ',
		' @ts-ignore',
		' @ts-nocheck',
		' svelte-ignore state_referenced_locally',
		' svelte-ignore a11y_no_noninteractive_tabindex ',
		' svelte-ignore a11y_click_events_have_key_events -- - ',
		' oxlint-disable-next-line no-console',
		' oxlint-disable no-console',
		' eslint-disable-line no-console --'
	])
		assert.notEqual(waiver_problem(bare), null, bare);
	for (const fine of [
		' @ts-expect-error a private field the test reads on purpose',
		' @ts-expect-error -- the old signature, kept for one release',
		' @ts-ignore the generated types lag one release',
		' svelte-ignore state_referenced_locally -- the first value only, by design',
		' svelte-ignore a11y_no_noninteractive_tabindex -- a scroll region needs focus ',
		' oxlint-disable-next-line no-console -- the CLI prints to stdout',
		' the svelte-ignored warnings are listed in svelte.config.js',
		' a comment about @ts-ignore in general'
	])
		assert.equal(waiver_problem(fine), null, fine);
});

test('a string, a test name or docs prose that names a directive is no waiver', () => {
	assert.deepEqual(
		problems_in(
			'packages/compiler/src/emit.ts',
			dedent`
				const head = \`// svelte-ignore state_referenced_locally\n\${body}\`;
				const tail = '// @ts-expect-error';
				it('keeps a svelte-ignore comment in the wrapper', () => {});
			`
		),
		[]
	);
	assert.deepEqual(
		problems_in(
			'apps/docs/src/content/docs/a/+doc.svx',
			dedent`
				Svelte reads a \`svelte-ignore\` comment above the line it waives.

				\`\`\`svelte
				<!-- svelte-ignore a11y_autofocus -->
				\`\`\`
			`
		),
		[]
	);
});

test('a bare waiver is found wherever a file can hold a comment', () => {
	assert.deepEqual(
		problems_in(
			'packages/core/test/a.test.ts',
			dedent`
				// @ts-ignore
				// @ts-nocheck
				// oxlint-disable-next-line no-console
				console.log(1);
			`
		),
		[
			'1: `@ts-ignore` says why after it: `// @ts-ignore <reason>`',
			'2: `@ts-nocheck` says why after it: `// @ts-nocheck <reason>`',
			'3: `oxlint-disable-next-line` says why after ` -- `: `// oxlint-disable-next-line <rule> -- <reason>`'
		]
	);
	assert.deepEqual(
		problems_in(
			'src/A.svelte',
			dedent`
				<script lang="ts">
					// svelte-ignore state_referenced_locally
					let x: number = 1;
				</script>

				<!-- svelte-ignore a11y_autofocus -->
				<input autofocus />
			`
		).length,
		2
	);
	assert.deepEqual(
		problems_in(
			'apps/docs/a/+doc.svx',
			dedent`
				<script>
					// @ts-expect-error
					import x from './x';
				</script>

				<!-- svelte-ignore a11y_autofocus -->
			`
		),
		[
			'2: `@ts-expect-error` says why after it: `// @ts-expect-error <reason>`',
			'6: `svelte-ignore` says why after ` -- `: `// svelte-ignore <code> -- <reason>`'
		]
	);
});

test('a file that does not parse fails: its waivers cannot be read', () => {
	assert.throws(() => comments_of('a.ts', 'const = ;'), /does not parse/);
});

test('only the comments a change adds are judged: an old bare waiver passes', () => {
	const dir = mkdtempSync(join(tmpdir(), 'new-waivers-'));
	const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
	try {
		git('init', '-q');
		git('config', 'user.email', 'test@example.com');
		git('config', 'user.name', 'test');
		writeFileSync(
			join(dir, 'A.svelte'),
			dedent`
				<script>
					// svelte-ignore state_referenced_locally
				</script>
			`
		);
		git('add', '-A');
		git('commit', '-qm', 'base');
		const base = git('rev-parse', 'HEAD').trim();
		writeFileSync(
			join(dir, 'A.svelte'),
			dedent`
				<script>
					// svelte-ignore state_referenced_locally
					// @ts-expect-error
					let x = 1;
				</script>
			`
		);
		writeFileSync(
			join(dir, 'b.ts'),
			dedent`
				// @ts-expect-error a reason
				const y: string = 1;
				const z = '// @ts-ignore';
			`
		);
		git('add', '-A');
		git('commit', '-qm', 'change');
		assert.deepEqual(new_waiver_problems(dir, base), [
			'A.svelte:3: `@ts-expect-error` says why after it: `// @ts-expect-error <reason>`'
		]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
