import { describe, it, expect } from 'vitest';
import { render_snippet } from '../src/markdown/snippet.ts';
import { diff_markers } from '../src/markdown/diff.ts';
import { infostring } from '../src/markdown/code.ts';
import { dedent } from '@ogygia/core/plugin/utils';
import { warm_highlighter } from './_highlight-warm.ts';

// ─────────────────────────────────────────────────────────────────────────────
// The `+++` / `---` fence dialect (svelte.dev's "change this code" prose form):
// markers come out before the code is highlighted, lines class as og-diff-add/remove.
// ─────────────────────────────────────────────────────────────────────────────

warm_highlighter({}, 'js');

const OPTS = { code: { meta: [infostring(), diff_markers()] } };
const highlight = async (code: string, lang: string) =>
	(await render_snippet(OPTS, code, lang)).html;

describe('diff_markers', () => {
	it('strips the markers and classes the lines', async () => {
		const html = await highlight(
			dedent`
				let a = 1;
				--- export let count;
				+++ let { count } = $props();
				a++;
			`,
			'js'
		);
		expect(html).not.toContain('+++');
		expect(html).not.toContain('---');
		expect(html).toContain('og-diff-add');
		expect(html).toContain('og-diff-remove');
		expect(html).toContain('has-og-diff');
		// the stripped source is what was tokenized — the removed line's code is present, marker-free
		expect(html).toContain('export');
		expect(html).toContain('$props');
	});

	it('is inert on a fence with no markers', async () => {
		const html = await highlight('let a = 1;\na++;', 'js');
		expect(html).not.toContain('og-diff');
		expect(html).not.toContain('has-og-diff');
	});

	it('a bare marker marks an added/removed EMPTY line', async () => {
		const html = await highlight(
			dedent`
			let a;
			+++
		`,
			'js'
		);
		expect(html).toContain('og-diff-add');
		expect(html).not.toContain('+++');
	});

	it('leaves marker-like code alone: no space, no dialect', async () => {
		const html = await highlight('let x = i+++j;\n---x;', 'js');
		// `---x;` has no space after the marker — not the dialect (it's real minus-minus-minus code)
		expect(html).not.toContain('og-diff');
	});

	it('skips languages where a leading --- is real syntax (yaml)', async () => {
		const html = await highlight(
			dedent`
			---
			title: hi
			---
		`,
			'yaml'
		);
		expect(html).not.toContain('og-diff');
		// the separators survive untouched
		expect(html.match(/---/g)!.length).toBeGreaterThanOrEqual(2);
	});

	it('marks each variant of a fence on its own lines (a meta parser, read where each variant highlights)', async () => {
		const html = await highlight('let a;\n+++ let b;', 'ts');
		expect(html).toMatch(/<span class="l og-diff og-diff-add">/);
		expect(html.match(/<span class="l/g)!.length).toBe(2);
	});
});
