// One highlighter per set of languages, made once and kept. Rendering snippets, or highlighting
// with a config other than the last one, does not load the languages again each time.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { highlight, normalize_highlight, fence_config_key } from '../src/markdown/highlight.ts';
import { render_snippet } from '../src/markdown/snippet.ts';
import { default_pipeline } from '../src/markdown/code-render.ts';
import { __set_fence_cache_dir } from '../src/markdown/fence-cache.ts';
import { LANGUAGES, load_language } from '../src/markdown/languages.ts';
import { warm_highlighter } from './_highlight-warm.ts';

vi.mock('../src/markdown/languages.ts', async (importOriginal) => {
	const real = await importOriginal<typeof import('../src/markdown/languages.ts')>();
	return { ...real, load_language: vi.fn(real.load_language) };
});

warm_highlighter();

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

it('every language the highlighter names loads, with its tokenizer and its highlighter', async () => {
	for (const name of LANGUAGES) {
		const module = await load_language(name);
		expect(typeof module?.language, name).toBe('function');
		expect(typeof module?.tokenize, name).toBe('function');
	}
	expect(load_language('not-a-language')).toBeUndefined();
}, 60_000);

it('two language sets are two highlighters, and two cache keys', async () => {
	const js = { langs: ['js'] };
	const css = { langs: ['css'] };
	expect(await highlight('const x = 1;', 'js', js)).toContain('tok keyword');
	expect(await highlight('const x = 1;', 'js', css)).not.toContain('tok keyword');
	const pipe = default_pipeline();
	expect(fence_config_key(normalize_highlight(js), pipe)).not.toEqual(
		fence_config_key(normalize_highlight(css), pipe)
	);
}, 30_000);

it('snippets, and highlights that alternate configs, do not load the languages each time', async () => {
	vi.mocked(load_language).mockClear();
	const run = Math.random().toString(36).slice(2);
	for (let i = 0; i < 12; i++) await render_snippet(null, `let v${i}_${run} = ${i};`, 'js');
	const a = { langs: ['js', 'ts'] };
	const b = { langs: ['js', 'json'] };
	for (let i = 0; i < 6; i++) {
		await highlight(`let a${i} = 1;`, 'js', a);
		await highlight(`let b${i} = 1;`, 'js', b);
	}
	expect(vi.mocked(load_language).mock.calls.map(([name]) => name)).toEqual([
		'javascript',
		'typescript',
		'javascript',
		'json'
	]);
}, 60_000);
