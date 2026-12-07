// The new-waivers gate (./new-waivers.ts): which lines are waivers without a reason, and that only
// the lines a change adds are judged. Run by plain node: `node --test internal/checks/new-waivers.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { new_waiver_problems, waiver_problem } from './new-waivers.ts';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

test('a waiver with no reason is named; one with a reason, or no waiver, is not', () => {
	for (const bare of [
		'// @ts-expect-error',
		'\t// @ts-expect-error  ',
		'/* @ts-expect-error */',
		'// svelte-ignore state_referenced_locally',
		'<!-- svelte-ignore a11y_no_noninteractive_tabindex -->',
		'<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->'
	])
		assert.notEqual(waiver_problem(bare), null, bare);
	for (const fine of [
		'// @ts-expect-error a private field the test reads on purpose',
		'// @ts-expect-error -- the old signature, kept for one release',
		'// svelte-ignore state_referenced_locally -- the first value only, by design',
		'<!-- svelte-ignore a11y_no_noninteractive_tabindex -- a scroll region needs focus -->',
		'const x = 1;',
		'// the svelte-ignored warnings are listed in svelte.config.js'
	])
		assert.equal(waiver_problem(fine), null, fine);
});

test('only the lines a change adds are judged: an old bare waiver passes', () => {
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
