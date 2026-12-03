import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { create_highlight } from 'mdsvex/highlight';
import { highlight, normalize_highlight, fence_config_key } from '../src/markdown/highlight.ts';
import { render_snippet } from '../src/markdown/snippet.ts';
import { default_pipeline } from '../src/markdown/code.ts';
import { __set_fence_cache_dir } from '../src/markdown/fence-cache.ts';

vi.mock('mdsvex/highlight', async (importOriginal) => {
	const real = await importOriginal<typeof import('mdsvex/highlight')>();
	return { ...real, create_highlight: vi.fn(real.create_highlight) };
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-highlight-'));
beforeAll(() => __set_fence_cache_dir(tmp));
afterAll(() => {
	__set_fence_cache_dir(undefined);
	fs.rmSync(tmp, { recursive: true, force: true });
});

it('a highlight before markdown is set up fails, naming the config that sets it up', async () => {
	await expect(highlight('const x = 1;', 'js')).rejects.toMatchObject({
		code: 'content_highlight_unconfigured'
	});
});

it('highlight() with a line highlight past the end of its code fails coded, naming the line', async () => {
	await expect(highlight('let a = 1;', 'js', { langs: ['js'] }, '{9}')).rejects.toMatchObject({
		code: 'content_markdown_compile_failed',
		message: expect.stringMatching(/^\[ogygia\] highlight\(\):1:0: .*line 9 is beyond the fence/)
	});
});

it('a name in langs that mdsvex has no language for fails the build, naming it', async () => {
	await expect(highlight('x', 'js', { langs: ['js', 'klingon'] })).rejects.toMatchObject({
		code: 'content_langs_unknown',
		message: expect.stringContaining("'klingon'")
	});
});

it('two language sets are two highlighters, and two cache keys', async () => {
	const js = { langs: ['js'] };
	const css = { langs: ['css'] };
	expect(await highlight('const x = 1;', 'js', js)).toContain('tok keyword');
	expect(await highlight('const x = 1;', 'js', css)).not.toContain('tok keyword');
	const pipe = default_pipeline();
	expect(fence_config_key(normalize_highlight(js), pipe)).not.toEqual(
		fence_config_key(normalize_highlight(css), pipe)
	);
});

it('snippets, and highlights that alternate configs, make each highlighter once', async () => {
	const run = Math.random().toString(36).slice(2);
	const a = { langs: ['js', 'ts', 'json'] };
	const b = { langs: ['js', 'yaml'] };
	vi.mocked(create_highlight).mockClear();
	for (let i = 0; i < 12; i++) await render_snippet(null, `let v${i}_${run} = ${i};`, 'js');
	for (let i = 0; i < 6; i++) {
		await highlight(`let a${i}_${run} = 1;`, 'js', a);
		await highlight(`let b${i}_${run} = 1;`, 'js', b);
	}
	expect(vi.mocked(create_highlight)).toHaveBeenCalledTimes(3);
});
