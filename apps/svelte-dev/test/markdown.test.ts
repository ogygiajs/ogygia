import { describe, expect, it, vi } from 'vitest';
import { compile } from 'mdsvex/compile';
import { dedent } from 'ogygia/plugin/utils';
import { create_highlight, load_default_languages, type HighlightConfig } from 'mdsvex/highlight';
import { highlight, type Fence } from '@ogygia/content/markdown';
import { admonitions } from '../src/lib/markdown/admonitions.ts';
import { twoslash_highlighters, twoslash_meta } from '../src/lib/markdown/twoslash.ts';

type Twoslash = ReturnType<typeof twoslash_highlighters>;
import { brace_safe, expandTypes } from '../src/lib/markdown/expand-types.ts';
import { commonmark, to_pfm } from '../src/lib/markdown/commonmark.ts';
import { sanitize_doc } from '../src/lib/markdown/type-docs.ts';

const html = (md: string) => compile(md, { highlight: false, parse_plugins: [admonitions] }).code;

describe('admonitions', () => {
	it('a note is a blockquote with the class note, without its marker', () => {
		const md = dedent`
			> [!NOTE] Hello
			> world *x*
		`;
		expect(html(md)).toBe(dedent`
			<blockquote class="note">
			<p>Hello
			world <strong>x</strong></p>
			</blockquote>
		`);
	});

	it('a marker alone on its line leaves no line break behind', () => {
		const md = dedent`
			> [!NOTE]
			> Hello
		`;
		expect(html(md)).toBe(dedent`
			<blockquote class="note">
			<p>Hello</p>
			</blockquote>
		`);
	});

	it('details take their summary from the first line', () => {
		const md = dedent`
			> [!DETAILS] Title here
			> body
			>
			> more
		`;
		expect(html(md)).toBe(dedent`
			<blockquote class="note">
			<details><summary>Title here</summary><p>body</p><p>more</p></details>
			</blockquote>
		`);
	});

	it('legacy is a details block named Legacy mode', () => {
		const md = dedent`
			> [!LEGACY]
			> In Svelte 4
		`;
		expect(html(md)).toBe(dedent`
			<blockquote>
			<details class="legacy"><summary>Legacy mode</summary><p>In Svelte 4</p></details>
			</blockquote>
		`);
	});

	it('deprecated is a blockquote with the class deprecated', () => {
		expect(html('> [!DEPRECATED] gone\n')).toBe(dedent`
			<blockquote class="deprecated">
			<p>gone</p>
			</blockquote>
		`);
	});

	it('a plain blockquote stays as it is', () => {
		expect(html('> plain\n')).toBe(dedent`
			<blockquote>
			<p>plain</p>
			</blockquote>
		`);
	});
});

describe('twoslash', () => {
	const mark = twoslash_meta();
	const fence = (lang: string, raw_meta = '', source = 'const a = 1;'): Fence => ({
		lang,
		raw_meta,
		meta: {},
		source
	});
	const map = (async () =>
		twoslash_highlighters(create_highlight({ languages: await load_default_languages() })))();

	it('marks every script fence', () => {
		expect(['js', 'ts', 'svelte'].map((lang) => mark(fence(lang)).raw_meta)).toEqual([
			'twoslash',
			'twoslash',
			'twoslash'
		]);
	});

	it('keeps the rest of the meta, and marks a fence once', () => {
		expect(mark(fence('ts', 'title="a.ts"')).raw_meta).toBe('title="a.ts" twoslash');
		expect(mark(fence('ts', 'twoslash')).raw_meta).toBe('twoslash');
	});

	it('leaves other languages alone', () => {
		expect(mark(fence('css')).raw_meta).toBe('');
		expect(mark(fence('bash')).raw_meta).toBe('');
	});

	const twoslashed = async (lang: string, source: string, twoslash?: Twoslash, alias?: string) => {
		const f = mark({ lang, raw_meta: '', meta: {}, source });
		const languages = alias === undefined ? {} : { languages: { [alias]: 'typescript' } };
		return highlight(
			f.source,
			f.lang,
			{ highlight: { twoslash: twoslash ?? (await map), ...languages } },
			f.raw_meta
		);
	};
	const own_highlighter = () => `own-${Math.random().toString(36).slice(2)}`;

	it('a fence that does not type-check here renders plain, with no directive or preamble', async () => {
		const html = await twoslashed(
			'ts',
			dedent`
				import { x } from "not-installed";
				// ---cut---
				x();
			`
		);
		expect(html).not.toContain('twoslash-hover');
		expect(html).not.toContain('not-installed');
		expect(html).not.toContain('injected.d.ts');
		expect(html).toContain('x');
		expect(html).toMatch(/<pre[^>]*tabindex="0"/);
	}, 120_000);

	it('a fence that does not type-check warns once, with a code, naming the fence and the error', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const missing = `not-installed-${Math.random().toString(36).slice(2)}`;
			await twoslashed('ts', `import { y } from "${missing}";\ny();`);
			const said = warn.mock.calls.map((c) => c.join(' '));
			expect(said).toHaveLength(1);
			expect(said[0]).toContain('twoslash_unchecked');
			expect(said[0]).toContain(missing);
		} finally {
			warn.mockRestore();
		}
	}, 120_000);

	it('the plain render of a fence that does not type-check says what its highlighter warned', async () => {
		const real = create_highlight({ languages: await load_default_languages() });
		const plain: HighlightConfig = {
			block(code, lang, meta, ctx) {
				ctx.warn('annotation', 'the plain highlighter warned here');
				return real.block(code, lang, meta, ctx);
			},
			inline: (code, lang, ctx) => real.inline(code, lang, ctx)
		};
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const missing = `not-installed-${Math.random().toString(36).slice(2)}`;
			await twoslashed(
				'ts',
				`import { z } from "${missing}";\nz();`,
				twoslash_highlighters(plain),
				own_highlighter()
			);
			const said = warn.mock.calls.map((c) => c.join(' '));
			expect(said.filter((s) => s.includes('the plain highlighter warned here'))).toEqual([
				'[svelte-dev] twoslash_plain_warning: annotation: the plain highlighter warned here'
			]);
		} finally {
			warn.mockRestore();
		}
	}, 120_000);

	it('a fence that does not type-check and has no plain highlighter fails with a code', async () => {
		const plain: HighlightConfig = { block: () => null, inline: () => null };
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const missing = `not-installed-${Math.random().toString(36).slice(2)}`;
			await expect(
				twoslashed(
					'ts',
					`import { w } from "${missing}";\nw();`,
					twoslash_highlighters(plain),
					own_highlighter()
				)
			).rejects.toThrow('[svelte-dev] twoslash_plain_missing: no plain highlighter for ts');
		} finally {
			warn.mockRestore();
		}
	}, 120_000);

	it('each fence is type-checked once, whether it passes or fails', async () => {
		const own = await map;
		const runs: string[] = [];
		const counted: Twoslash = Object.fromEntries(
			Object.entries(own).map(([lang, run]) => [
				lang,
				(code: string, render?: Parameters<typeof run>[1]) => {
					runs.push(lang);
					return run(code, render);
				}
			])
		);
		const run = Math.random().toString(36).slice(2);
		await twoslashed('ts', `const once_${run} = 1;`, counted);
		await twoslashed('ts', `import { x } from "not-installed-${run}";\nx();`, counted);
		expect(runs).toEqual(['typescript', 'typescript']);
	}, 120_000);

	it('a fence that imports what only an app has (./$types, $env, $lib) type-checks against the hidden preamble, which never shows', async () => {
		const html = await twoslashed(
			'js',
			dedent`
				/** @type {import('./$types').PageLoad} */
				export function load({ params }) {
					return { slug: params.slug };
				}
			`
		);
		expect(html).toContain('twoslash-hover');
		expect(html).not.toContain('injected.d.ts');
		expect(html).not.toContain('---cut---');
		for (const source of [
			`import { env } from '$env/dynamic/private';\nconsole.log(env.X);`,
			`import thing from '$lib/thing';\nthing();`
		])
			expect(await twoslashed('js', source)).toContain('twoslash-hover');
	}, 120_000);

	it('a svelte fence type-checks with runes', async () => {
		const html = await twoslashed(
			'svelte',
			dedent`
				<script>
					let count = $state(0);
				</script>

				<button onclick={() => count++}>{count}</button>
			`
		);
		expect(html).toContain('twoslash-hover');
		expect(html).not.toContain('@filename');
	}, 120_000);

	it('a fence with +++ / --- marks is not marked, and shows no directive or preamble', () => {
		const f = mark({
			lang: 'js',
			raw_meta: '',
			meta: {},
			source: dedent`
				// @errors: 2304
				const hidden = 1;
				// ---cut---
				let +++count+++ = 0;
			`
		});
		expect(f.raw_meta).toBe('');
		expect(f.source).toBe('let +++count+++ = 0;');
	});

	it('a cut alone is no mark: the fence is twoslash', () => {
		const cut = dedent`
			const a = 1;
			// ---cut---
			a;
		`;
		expect(mark(fence('ts', '', cut)).raw_meta).toBe('twoslash');
	}, 120_000);
});

describe('expandTypes', () => {
	type Transform = (this: unknown, code: string, id: string) => Promise<unknown>;
	const run = (code: string, id: string) =>
		(expandTypes().transform as Transform).call({ addWatchFile() {}, warn() {} }, code, id);

	it('a page imported as text (?raw, ?url, ?inline) is left as written: its directive is not expanded', async () => {
		const page = dedent`
			# Motion

			> MODULE: svelte/motion
		`;
		for (const q of ['?raw', '?url', '?inline'])
			expect(await run(page, `/app/content/motion.md${q}`)).toBe(null);
	});

	it('a page whose frontmatter only a lenient parser reads (title: @sveltejs/kit) still expands', async () => {
		const page = dedent`
			---
			title: @sveltejs/kit
			---

			> MODULE: svelte/motion
		`;
		const out = await run(page, '/app/content/kit.md');
		expect(out).toMatchObject({ code: expect.stringContaining('title: @sveltejs/kit') });
	}, 120_000);

	it('a brace in generated reference prose is a character, and one in code stays as written', () => {
		const md = dedent`
			Takes \`{ a }\` or {b}.

			\`\`\`ts
			let c = { d };
			\`\`\`
		`;
		expect(brace_safe(md)).toBe(dedent`
			Takes \`{ a }\` or &#123;b&#125;.

			\`\`\`ts
			let c = { d };
			\`\`\`
		`);
	});

	it('a tag in generated reference prose is text, not an element, and one in code stays as written', () => {
		const doc = dedent`
			Write <svelte:options runes />, or \`<svelte:head>\`.

			\`\`\`svelte
			<svelte:window />
			\`\`\`
		`;
		const out = html(sanitize_doc(doc));
		expect(html(doc)).toContain('<svelte:options runes />');
		expect(out).not.toContain('<svelte:options');
		expect(out).toContain('&lt;svelte:options runes /&gt;');
		expect(sanitize_doc(doc)).toContain('`<svelte:head>`');
		expect(sanitize_doc(doc)).toContain('<svelte:window />');
	});
});

describe('commonmark', () => {
	it('a CommonMark page renders as written: *x* is emphasis, **x** strong, an alert an admonition', () => {
		const md = dedent`
			# Title

			Some *emphasis* and **strong** text.

			> [!NOTE] Hello
			> world

			\`\`\`js
			let a = 1;
			\`\`\`
		`;
		const out = html(to_pfm(md));
		expect(out).toContain('<em>emphasis</em>');
		expect(out).toContain('<strong>strong</strong>');
		expect(out).toContain('<blockquote class="note">');
		expect(out).not.toContain('[!NOTE]');
		expect(out).toContain('let a = 1;');
	});

	it('a page whose text looks like the kept-alert placeholder keeps that text as written', () => {
		const md = 'See ogalertkeptnotex and ogalertkeptwarningx here.\n';
		expect(to_pfm(md)).toBe(md);
	});

	it('a page imported as text (?raw) is left as written', () => {
		const run = commonmark().transform as (code: string, id: string) => unknown;
		expect(run('*x*', '/app/content/a.md?raw')).toBe(null);
		expect(run('*x*', '/app/content/a.md')).toMatchObject({ code: '_x_\n' });
	});
});
