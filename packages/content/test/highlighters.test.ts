import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { create_highlight } from 'mdsvex/highlight';
import {
	get_highlighter,
	highlight,
	configure_highlight,
	fence_config_key
} from '../src/markdown/highlight.ts';
import { render_snippet } from '../src/markdown/snippet.ts';

const AT = { file: '/app/src/x.ts', line: 1, column: 0 };
import { default_pipeline, type CodePipeline } from '../src/markdown/code.ts';
import { cache_identity } from '../src/markdown/cache-identity.ts';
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
	await expect(highlight('let a = 1;', 'js', {}, '{9}')).rejects.toMatchObject({
		code: 'content_markdown_compile_failed',
		message: expect.stringMatching(/^\[ogygia\] highlight\(\):1:0: .*line 9 is beyond the fence/)
	});
});

it('highlight() with a highlighter mdsvex cannot start (an alias cycle) fails coded, with the reason mdsvex gives', async () => {
	await expect(
		highlight('let a = 1;', 'js', { highlight: { languages: { a: 'b', b: 'a' } } })
	).rejects.toMatchObject({
		code: 'content_markdown_compile_failed',
		message: expect.stringMatching(/^\[ogygia\] highlight\(\):1:0: .*alias cycle/)
	});
});

it('an og.code snippet whose twoslash map names a language mdsvex lacks fails coded, with the reason mdsvex gives', async () => {
	await expect(
		render_snippet({ highlight: { twoslash: { zig: () => '' } } }, 'let a = 1;', 'js', '', AT)
	).rejects.toMatchObject({
		code: 'content_markdown_compile_failed',
		message: expect.stringContaining('highlight.twoslash.zig is not a language')
	});
});

it('highlight() with a twoslash object that is not a map fails with its own code, never wrapped', async () => {
	await expect(
		highlight('let a = 1;', 'js', { highlight: { twoslash: { a: 1 } as object } })
	).rejects.toMatchObject({ code: 'content_twoslash_invalid' });
});

it('highlight() names a key it does not take as passed to highlight(), not as a markdown key', async () => {
	await expect(
		highlight('let a = 1;', 'js', { wrapper_class: 'x' } as object)
	).rejects.toMatchObject({
		code: 'content_markdown_option_unknown',
		message: expect.stringMatching(/^\[ogygia\] highlight\(\)'s wrapper_class is not/)
	});
	await expect(
		highlight('let a = 1;', 'js', { highlight: { line_numbers: true } as object })
	).rejects.toMatchObject({
		message: expect.stringMatching(/^\[ogygia\] highlight\(\)'s highlight\.line_numbers is not/)
	});
});

it('markdown.langs, which an earlier ogygia took, fails the build and says what loads instead', () => {
	expect(() => configure_highlight({ langs: ['js'] } as object)).toThrow(
		expect.objectContaining({
			code: 'content_markdown_option_removed',
			message: expect.stringContaining('markdown.langs')
		})
	);
});

it('two highlight configs are two highlighters, and two cache keys', async () => {
	const plain = {};
	const numbered = { highlight: { lineNumbers: true } };
	expect(await highlight('const x = 1;', 'js', plain)).not.toContain('class="ln"');
	expect(await highlight('const x = 1;', 'js', numbered)).toContain('class="ln"');
	const pipe = default_pipeline();
	expect(fence_config_key(configure_highlight(plain), pipe)).not.toEqual(
		fence_config_key(configure_highlight(numbered), pipe)
	);
});

it('snippets, and highlights that alternate configs, make each highlighter once', async () => {
	const run = Math.random().toString(36).slice(2);
	const a = { highlight: { defaultLanguage: 'yaml' } };
	const b = { highlight: { defaultLanguage: 'toml' } };
	await render_snippet(null, `let warm_${run} = 0;`, 'js', '', AT);
	vi.mocked(create_highlight).mockClear();
	for (let i = 0; i < 12; i++) await render_snippet(null, `let v${i}_${run} = ${i};`, 'js', '', AT);
	expect(vi.mocked(create_highlight)).toHaveBeenCalledTimes(0);
	for (let i = 0; i < 6; i++) {
		await highlight(`let a${i}_${run} = 1;`, 'js', a);
		await highlight(`let b${i}_${run} = 1;`, 'js', b);
	}
	expect(vi.mocked(create_highlight)).toHaveBeenCalledTimes(2);
});

it("a fence's +++ / --- marks reach only its own block, and block() answers synchronously", async () => {
	const h = await get_highlighter(configure_highlight());
	const ctx = { filename: undefined, unknown_language() {}, warn() {} };
	const marked = h.marked('let a = 1;\nlet b = 2;', 'ts', '', ctx, [
		{ lines: [2], class: 'only-here' }
	]);
	expect(marked).not.toBeInstanceOf(Promise);
	expect(marked!.body).toContain('only-here');
	expect(h.marked('let a = 1;\nlet b = 2;', 'ts', '', ctx, [])!.body).not.toContain('only-here');
});

it('two different variant lists give two fence cache keys, whatever their names and keys hold', () => {
	const generate = () => null;
	const id = cache_identity(generate);
	const pref = (name: string) => ({ name }) as CodePipeline['variants'][number]['pref'];
	const two: CodePipeline = {
		meta: [],
		variants: [
			{ pref: pref('a'), cache_key: 'k1', generate },
			{ pref: pref('b'), cache_key: 'k2', generate }
		]
	};
	const one: CodePipeline = {
		meta: [],
		variants: [{ pref: pref('a'), cache_key: `k1:${id},b:k2`, generate }]
	};
	const cfg = configure_highlight({});
	expect(fence_config_key(cfg, two)).not.toEqual(fence_config_key(cfg, one));
});
