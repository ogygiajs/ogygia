import { describe, expect, it, vi } from 'vitest';
import type { ParsePlugin } from 'mdsvex/compile';
import { compile } from 'svelte/compiler';
import { extensions, ogygiaPreprocess } from '../src/markdown/index.ts';
import { highlight, configure_highlight } from '../src/markdown/highlight.ts';
import { dedent } from '@ogygia/core/plugin/utils';
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bridge } from '../src/bridge.ts';
import { compiled } from './_compile.ts';

describe('markdown preset', () => {
	it('exposes .svx / .md extensions', () => {
		expect([...ogygiaPreprocess.extensions]).toEqual(['.svx', '.md']);
		expect([...extensions]).toEqual(['.svx', '.md']);
	});

	it('ogygiaPreprocess() returns an mdsvex preprocessor', () => {
		const pp = ogygiaPreprocess();
		expect(pp).toBeTruthy();
		expect(typeof pp).toBe('object');
	});

	it('the highlighter defaults to the code-only wrapper', () => {
		expect(configure_highlight().wrapperClass).toBe('code-only');
	});
});

describe('wrapperClass', () => {
	it('wraps a block in a div of that class, or leaves it bare for false', async () => {
		const wrapped = await highlight('let a = 1;', 'js', { wrapperClass: 'w' });
		expect(wrapped).toMatch(/^<div class="w"><pre[^]*<\/pre><\/div>$/);
		expect(await highlight('let a = 1;', 'js', { wrapperClass: false })).toMatch(
			/^<pre[^]*<\/pre>$/
		);
	});
});

const render = async (src: string): Promise<string> => {
	return compiled(ogygiaPreprocess(), { content: src, filename: '/x/page.md' });
};

/** Pull the `metadata` object literal the module script exports, parsed back to a value. */
const metadataOf = (
	code: string
): { headings: Array<{ depth: number; id: string; text: string }> } => {
	const m = /export const metadata = (\{.*?\});/s.exec(code);
	if (!m) throw new Error('no metadata export found');
	return JSON.parse(m[1]!);
};

const text_of = (html: string): string =>
	html
		.replace(/<[^>]*>/g, '')
		.replace(/&#123;/g, '{')
		.replace(/&#125;/g, '}')
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, '<')
		.replace(/&amp;/g, '&');

const FENCE_OF_SPECIALS = `${dedent`
	\`\`\`ts
	const s = \`a \${b}\` + "\\\\n" + {c};
	\`\`\`
`}\n`;

const TEXT_FENCE = `${dedent`
	\`\`\`text
	const a = 1;
	\`\`\`
`}\n`;

describe('code dialect', () => {
	it('an option mdsvex 1.x removed fails the build, naming it and what to use instead', () => {
		const removed: ReadonlyArray<readonly [object, string]> = [
			[{ code: { transformers: [] } }, 'transformers'],
			[{ themes: {} }, 'themes'],
			[{ defaultColor: 'light' }, 'defaultColor'],
			[{ remark: [] }, 'remark'],
			[{ rehype: [] }, 'rehype'],
			[{ layout: './L.svelte' }, 'layout']
		];
		for (const [options, name] of removed) {
			expect(() => ogygiaPreprocess(options), name).toThrow(
				expect.objectContaining({
					code: 'content_markdown_option_removed',
					message: expect.stringContaining(name)
				})
			);
		}
	});

	it('highlight() refuses an option mdsvex 1.x removed, as the markdown config does', async () => {
		const { highlight } = await import('../src/markdown/highlight.ts');
		// @ts-expect-error -- themes is a removed option, passed to see it refused
		await expect(highlight('x', 'js', { themes: {} })).rejects.toMatchObject({
			code: 'content_markdown_option_removed'
		});
	});

	it('a variant generator produces a multi-variant switcher (both versions inline)', async () => {
		const casing = {
			pref: { name: 'case', values: ['lower', 'upper'], default: 'lower' },
			generate: (f: { lang: string; source: string }) =>
				f.lang === 'bash'
					? [
							{ label: 'lower', value: 'lower', fence: f },
							{ label: 'UPPER', value: 'upper', fence: { ...f, source: f.source.toUpperCase() } }
						]
					: null
		};
		const pp = ogygiaPreprocess({ code: { variants: [casing as never] } });
		const c = await compiled(pp, {
			content: dedent`
			\`\`\`bash
			echo hi
			\`\`\`
		`,
			filename: '/x/page.md'
		});
		expect(c).not.toContain('\\"');
		expect(c).toContain('class="og-code"');
		expect(c).toContain('data-pref="case"');
		expect(c).toContain('data-pref-set="upper"');
		expect((c.match(/class="og-variant"/g) ?? []).length).toBe(2);
		expect(c).toContain('ECHO');
		expect((c.match(/class="og-variant-btn"/g) ?? []).length).toBe(2);
	});

	it('a plain fence (no variant claims it) stays the single-variant path', async () => {
		const casing = {
			pref: { name: 'case', values: ['a', 'b'], default: 'a' },
			generate: (f: { lang: string }) =>
				f.lang === 'bash'
					? [
							{ label: 'a', value: 'a', fence: f },
							{ label: 'b', value: 'b', fence: f }
						]
					: null
		};
		const pp = ogygiaPreprocess({ code: { variants: [casing as never] } });
		const out = await compiled(pp, {
			content: dedent`
			\`\`\`ts
			const a = 1;
			\`\`\`
		`,
			filename: '/x/page.md'
		});
		expect(out).not.toContain('og-code');
		expect(out).toContain('data-lang="ts"');
	});

	it('the raw fence infostring highlights its lines ({1,3}) and words (/word/) with no setup', async () => {
		const pp = ogygiaPreprocess();
		const code = await compiled(pp, {
			content: dedent`
				\`\`\`js {1,3} /b/
				const a = 1;
				const b = 2;
				const c = 3;
				\`\`\`
			`,
			filename: '/x/page.md'
		});
		expect(code.match(/class="l highlight"/g)).toHaveLength(2);
		expect(code).toContain('highlighted-word');
	});

	it('a line highlight past the end of the fence fails the build, naming the fence', async () => {
		const pp = ogygiaPreprocess();
		await expect(
			pp.markup!({
				content: dedent`
					\`\`\`js {9}
					const a = 1;
					\`\`\`
				`,
				filename: `/x/page-${Date.now()}.md`
			})
		).rejects.toMatchObject({
			code: 'content_markdown_compile_failed',
			message: expect.stringContaining('page-')
		});
	});

	it('a fence in a language the highlighter lacks renders plain, with a coded warning', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const code = await render(dedent`
				\`\`\`klingon
				qapla
				\`\`\`

				\`\`\`klingon
				batlh
				\`\`\`
			`);
			expect(code).toContain('qapla');
			const said = warn.mock.calls.map((c) => c.join(' ')).filter((s) => s.includes('klingon'));
			expect(said).toHaveLength(1);
			expect(said[0]).toContain('content_markdown_warning');
		} finally {
			warn.mockRestore();
		}
	});

	it('a code block reaches Svelte as one {@html} string, and renders its code as written', async () => {
		const fence = FENCE_OF_SPECIALS;
		const code = await compiled(ogygiaPreprocess(), { content: fence, filename: '/x/html.md' });
		const pre = /<pre\b[^>]*>([\s\S]*?)<\/pre>/.exec(code)?.[1] ?? '';
		expect(pre.startsWith('{@html `')).toBe(true);
		const js = compile(code, { generate: 'server', filename: 'html.svelte' }).js.code;
		const dir = mkdtempSync(join(import.meta.dirname, '..', 'node_modules', '.render-'));
		try {
			writeFileSync(join(dir, 'page.js'), js);
			const page = (await import(join(dir, 'page.js'))).default;
			const { render: ssr } = await import('svelte/server');
			expect(text_of(ssr(page).body)).toContain('const s = `a ${b}` + "\\\\n" + {c};');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('a region page carries its code block as markup, with no {@html} left in it', async () => {
		const fence = FENCE_OF_SPECIALS;
		const code = await compiled(ogygiaPreprocess({ region: true }), {
			content: fence,
			filename: '/x/region-html.md'
		});
		const html = JSON.parse(/__ogygia_region = \{ html: (".*") \};/.exec(code)?.[1] ?? '""');
		expect(html).toContain('<code><span class="l">');
		expect(html).not.toContain('@html');
		expect(text_of(html)).toContain('const s = `a ${b}` + "\\\\n" + {c};');
	});

	it("an author's {@html} on a page the region emit bakes shows as text and runs nothing, while its code block still renders", async () => {
		const code = await compiled(ogygiaPreprocess({ region: true }), {
			content: ['Hi {@html `<b>bold</b>`} there', '', FENCE_OF_SPECIALS].join('\n'),
			filename: '/x/region-author-html.md'
		});
		const html = JSON.parse(/__ogygia_region = \{ html: (".*") \};/.exec(code)?.[1] ?? '""');
		expect(html).toContain('<p>Hi &#123;@html `');
		expect(text_of(html)).toContain('Hi {@html `bold`} there');
		expect(html).toContain('<code><span class="l">');
		expect(text_of(html)).toContain('const s = `a ${b}` + "\\\\n" + {c};');
		expect(html).not.toMatch(/[{}]/);
	});

	it('a text, txt or plaintext fence renders plain with no warning, and only text drops its data-lang, as on main', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			for (const lang of ['text', 'txt', 'plaintext', 'Text']) {
				const code = await render(
					`${dedent`
					\`\`\`${lang}
					const a = "x" <b>
					\`\`\`
				`}\n`
				);
				expect(code, lang).toContain('const a = &quot;x&quot; &lt;b&gt;');
				if (lang === 'text') expect(code, lang).not.toContain('data-lang=');
				else expect(code, lang).toContain(`data-lang="${lang}"`);
				expect(code, lang).not.toContain('class="tok');
			}
			expect(warn.mock.calls.map((c) => c.join(' '))).toEqual([]);
		} finally {
			warn.mockRestore();
		}
	});

	it('a text fence stays plain when the app sets a default language', async () => {
		const code = await compiled(
			ogygiaPreprocess({ highlight: { defaultLanguage: 'typescript' } }),
			{
				content: TEXT_FENCE,
				filename: '/x/default-text.md'
			}
		);
		expect(code).toContain('const a = 1;');
		expect(code).not.toContain('class="tok');
	});

	it('an app that names text as a language of its own keeps it', async () => {
		const code = await compiled(
			ogygiaPreprocess({ highlight: { languages: { text: 'typescript' } } }),
			{
				content: TEXT_FENCE,
				filename: '/x/own-text.md'
			}
		);
		expect(code).toContain('data-lang="text"');
		expect(code).toContain('class="tok');
	});
});

describe('parse plugins', () => {
	it("runs the app's own mdsvex parse plugin, before ogygia's pass", async () => {
		const stamp: ParsePlugin = {
			name: 'stamp',
			heading: {
				parse(node) {
					return () => {
						node.attrs['data-stamped'] = 'yes';
					};
				}
			}
		};
		const pp = ogygiaPreprocess({ parsePlugins: [stamp] });
		expect(await compiled(pp, { content: '# hi', filename: '/x/page.md' })).toContain(
			'data-stamped="yes"'
		);
	});
});

describe('scoped heading ids', () => {
	it('joins the ancestor path for auto-slugged headings', async () => {
		const code = await render(dedent`
			# A

			## B

			### C

			## D
		`);
		expect(code).toContain('<h1 id="a">');
		expect(code).toContain('id="a-b"');
		expect(code).toContain('id="a-b-c"');
		expect(code).toContain('id="a-d"');
		// The `### C` under the FIRST `## B` must not leak into the later `## D` scope.
		expect(code).not.toContain('id="a-d-c"');
	});

	it('metadata.headings carries the SAME scoped ids', async () => {
		const code = await render(dedent`
			# A

			## B

			### C

			## D
		`);
		const { headings } = metadataOf(code);
		// h1 is outside the default collect range (min 2) but still scopes its descendants.
		expect(headings).toEqual([
			{ depth: 2, id: 'a-b', text: 'B' },
			{ depth: 3, id: 'a-b-c', text: 'C' },
			{ depth: 2, id: 'a-d', text: 'D' }
		]);
	});

	it('keeps an explicit {#id} verbatim and scopes its children under it', async () => {
		const code = await render(dedent`
			## Setup {#install}

			### Step
		`);
		expect(code).toContain('id="install"'); // verbatim, NOT the `setup` slug, NOT prefixed
		expect(code).not.toContain('id="setup"');
		expect(code).toContain('id="install-step"'); // child scopes under the explicit id
	});

	it('de-dupes colliding scoped ids with a numeric suffix', async () => {
		const code = await render(dedent`
			# A

			## B

			## B
		`);
		expect(code).toContain('id="a-b"');
		expect(code).toContain('id="a-b-1"');
	});

	it('an explicit {#id} reserves it: a later heading that slugs to it gets a suffix', async () => {
		const code = await render(dedent`
			## Setup {#install}

			## Install
		`);
		expect(code).toContain('id="install"');
		expect(code).toContain('id="install-1"');
	});

	it("a heading's permalink label is static text, whatever its code holds", async () => {
		const code = await render('## The `{count}` prop & <x> "q"');
		expect(code).toContain(
			'aria-label="Permalink to “The &#123;count&#125; prop &amp; &lt;x> “q””"'
		);
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});

	it('an overridden link or image keeps its text static: alt braces never open an expression', async () => {
		const pp = ogygiaPreprocess({ region: false, overrides: { tags: ['a', 'img'] } });
		const out = await compiled(pp, {
			content: '[a](/x?a&b) ![He said "hi" \\{x\\} & \\<b>](/i.png)\n',
			filename: '/x/slot.md'
		});
		expect(out).toContain('href="/x?a&amp;b"');
		expect(out).toContain('alt="He said &quot;hi&quot; &#123;x&#125; &amp; &lt;b>"');
	});

	it('a heading of an expression slugs it as written: `# {title}` is `title`, not `section`', async () => {
		const code = await render(dedent`
			# {title}

			## Step {n} of {total}
		`);
		expect(code).toContain('id="title"');
		expect(code).toContain('id="title-step-n-of-total"');
	});

	it('a heading with inline code shows its braces in metadata.headings, not entities', async () => {
		const code = await render('## The `{count}` prop');
		expect(metadataOf(code).headings).toEqual([
			{ depth: 2, id: 'the-count-prop', text: 'The {count} prop' }
		]);
	});
});

describe('the compiled module', () => {
	it('leaves a .svelte file to the Vite plugin', async () => {
		const out = await ogygiaPreprocess().markup?.({
			content: '<p>hi</p>',
			filename: '/x/a.svelte'
		});
		expect(out).toBeUndefined();
	});

	it('a frontmatter value holding </script> cannot end the module script', async () => {
		const code = await render(dedent`
			---
			title: a </script><script>alert(1)</script>
			---

			# Hi
		`);
		expect(code.match(/<\/script>/g)).toHaveLength(1);
		expect(code).toContain('\\u003c/script>');
		expect(() => compile(code, { generate: 'server' })).not.toThrow();
	});

	it('adds its lines to a page that has its own module script, never a second one', async () => {
		const code = await render(dedent`
			<script module>
				export const x = 1;
			</script>

			# Hi
		`);
		expect(code.match(/<script (?:context="module"|module)>/g)).toHaveLength(1);
		expect(() => compile(code, { generate: 'server' })).not.toThrow();
	});

	it('gives a page with no module script a Svelte 5 `<script module>`, as mdsvex 1.x writes one', async () => {
		const code = await render('Hi.\n');
		expect(code.startsWith('<script module>\n')).toBe(true);
		expect(code).not.toContain('context="module"');
		expect(() => compile(code, { generate: 'server' })).not.toThrow();
	});

	it('a fence with a title has one header: its data-file, with no figure caption', async () => {
		const code = await render(dedent`
			\`\`\`ts title="a.ts"
			let a = 1;
			\`\`\`
		`);
		expect(code).toContain('data-file="a.ts"');
		expect(code).not.toMatch(/<figure|<figcaption/);
	});

	it('a fence with an unquoted title shows it as its file, as a quoted one does', async () => {
		const code = await render(dedent`
			\`\`\`ts title=vite.config.ts
			let a = 1;
			\`\`\`
		`);
		expect(code).toContain('data-file="vite.config.ts"');
	});

	it('a page with no plugin of the app’s own keeps no plugin data', async () => {
		const code = await render(dedent`
			# Hi

			[a](/b)
		`);
		expect(code).not.toMatch(/plugin_data/);
	});

	it('an override for a tag markdown never writes fails the build, naming it and the tags it writes', async () => {
		const pp = ogygiaPreprocess({ overrides: { tags: ['a', 'marquee'] } });
		await expect(
			pp.markup!({ content: '# Hi', filename: `/x/over-${Date.now()}.md` })
		).rejects.toMatchObject({
			code: 'content_overrides_tag_unknown',
			message: expect.stringMatching(/'marquee'.*blockquote/)
		});
	});

	it('frontmatter the parser refuses fails with its own code, never wrapped as a compile failure', async () => {
		await expect(
			render(dedent`
				---
				: x
				---

				# Hi
			`)
		).rejects.toMatchObject({ code: 'content_frontmatter_empty_key' });
	});

	it('a code block keeps its tab stop and the page compiles with no warning about it', async () => {
		const code = await render(dedent`
			\`\`\`ts
			let a = 1;
			\`\`\`

			\`\`\`ts title="b.ts"
			let b = 2;
			\`\`\`
		`);
		expect(code.match(/<pre[^>]*tabindex="0"/g)).toHaveLength(2);
		const { warnings } = compile(code, { generate: 'server' });
		expect(warnings.map((w) => w.code)).toEqual([]);
	});

	it('a page emitted as a region ships its code block’s tab stop and no Svelte-only comment', async () => {
		const code = await compiled(ogygiaPreprocess({ region: true }), {
			content: dedent`
				\`\`\`ts
				let a = 1;
				\`\`\`
			`,
			filename: `/x/region-${Date.now()}.md`
		});
		expect(code).toContain('__ogygia_region');
		expect(code).toMatch(/\\u003Cpre[^>]*tabindex=\\"0\\"/);
		expect(code).not.toContain('svelte-ignore');
	});

	it('its raw source is a lazy self-import with a literal path Vite can split', async () => {
		const code = await render('# Hi');
		expect(code).toContain(
			'export const __ogygia_source = () => import("./page.md?raw").then((m) => m.default);'
		);
	});

	it('the build scan reads every page under src, skips node_modules, and keeps each compiled page', async () => {
		const root = mkdtempSync(join(tmpdir(), 'og-scan-'));
		mkdirSync(join(root, 'src/a'), { recursive: true });
		mkdirSync(join(root, 'src/node_modules'), { recursive: true });
		writeFileSync(join(root, 'src/a/page.md'), '# Kept');
		writeFileSync(join(root, 'src/node_modules/dep.md'), '# Skipped');
		writeFileSync(join(root, 'src/b.svelte'), '<p>not a page</p>');
		ogygiaPreprocess();
		await bridge.scan!({ root, readFile: (abs) => readFileSync(abs, 'utf8') });
		const files = [...bridge.contentModules].map(([file]) => file);
		expect(files).toEqual([join(root, 'src/a/page.md')]);
		expect([...bridge.contentModules][0]![1]).toContain('Kept');
		rmSync(root, { recursive: true, force: true });
	});

	it.skipIf(process.getuid?.() === 0)(
		'a folder under src the build scan cannot read holds no pages, and the scan still reads the rest',
		async () => {
			const root = mkdtempSync(join(tmpdir(), 'og-scan-'));
			mkdirSync(join(root, 'src/a'), { recursive: true });
			mkdirSync(join(root, 'src/shut'), { recursive: true });
			writeFileSync(join(root, 'src/a/page.md'), '# Kept');
			writeFileSync(join(root, 'src/shut/page.md'), '# Unread');
			chmodSync(join(root, 'src/shut'), 0o000);
			try {
				expect(() => readdirSync(join(root, 'src/shut'))).toThrow();
				ogygiaPreprocess();
				await bridge.scan!({ root, readFile: (abs) => readFileSync(abs, 'utf8') });
				expect([...bridge.contentModules].map(([file]) => file)).toEqual([
					join(root, 'src/a/page.md')
				]);
			} finally {
				chmodSync(join(root, 'src/shut'), 0o755);
				rmSync(root, { recursive: true, force: true });
			}
		}
	);
});

describe('code-block ids', () => {
	const FENCE = dedent`
		\`\`\`ts
		const x = 1;
		\`\`\`
	`;

	it('stamps a scoped `slug-code-<hash>` id onto the <pre> in the SSR HTML', async () => {
		const code = await render(['## Install', '', FENCE].join('\n'));
		expect(code).toMatch(/<pre [^>]*id="install-code-[a-z0-9]+"/);
	});

	it('the id of `let a = 1;` is the one the copy chrome gives it (test/browser/code-chrome.test.ts)', async () => {
		const code = await render(dedent`
			\`\`\`ts
			let a = 1;
			\`\`\`
		`);
		expect(code).toMatch(/<pre [^>]*id="code-3xrfri"/);
	});

	it('uses a bare `code-<hash>` id for a block before any heading', async () => {
		const code = await render([FENCE, '', '## Later'].join('\n'));
		// No heading precedes it, so no slug prefix.
		expect(code).toMatch(/<pre [^>]*id="code-[a-z0-9]+"/);
		expect(code).not.toMatch(/id="install-code-/);
	});

	it('gives two identical blocks in one section distinct ids', async () => {
		const code = await render(['## Install', '', FENCE, '', FENCE].join('\n'));
		const ids = [...code.matchAll(/<pre [^>]*id="(install-code-[a-z0-9-]+)"/g)].map((m) => m[1]);
		expect(ids).toHaveLength(2);
		expect(new Set(ids).size).toBe(2); // distinct
		expect(ids[1]).toBe(`${ids[0]}-2`); // second identical block gets the -2 suffix
	});

	it('is a stable content hash — the id survives inserting a block earlier in the section', async () => {
		const a = await render(['## Install', '', FENCE].join('\n'));
		const b = await render(
			['## Install', '', '```ts', 'const other = 9;', '```', '', FENCE].join('\n')
		);
		const idsOf = (code: string) =>
			[...code.matchAll(/<pre [^>]*id="(install-code-[a-z0-9]+)"/g)].map((m) => m[1]);
		const [only] = idsOf(a); // doc A has the one `const x = 1;` block
		// Inserting a different block BEFORE it in the same section must not retire its content-hash id.
		expect(idsOf(b)).toContain(only);
	});
});

describe('tab component injection (plain barrel)', () => {
	// TabGroup is a plain, overridable wrapper (its internal island carries the `wake`), so the injected
	// import is an ordinary barrel — no island mark, no `ogygia/content/tab-group` specifier, no upgrade.
	const INJECTED = `import { TabGroup, Tab } from '@ogygia/content';`;
	const CODE_GROUP = dedent`
		::: code-group
		\`\`\`bash [npm]
		npm i ogygia
		\`\`\`
		\`\`\`bash [pnpm]
		pnpm add ogygia
		\`\`\`
		:::
	`;

	it('::: code-group injects the plain TabGroup + Tab barrel import', async () => {
		const code = await render(['# T', '', CODE_GROUP].join('\n'));
		expect(code).toContain(INJECTED);
		// plain wrapper — never the island-mark form
		expect(code).not.toContain('ogygia/content/tab-group');
		expect(code).not.toMatch(/import \{[^}]*Tab[^}]*\}[^\n]*with \{/);
		// injected exactly once
		expect(code.split(INJECTED)).toHaveLength(2);
	});

	it('does not inject when no tab syntax is used', async () => {
		const code = await render(dedent`
			# Plain page

			No tabs here.
		`);
		expect(code).not.toContain(INJECTED);
	});

	it("leaves an author's `import { TabGroup, Tab } from 'ogygia/content'` untouched (no upgrade)", async () => {
		const code = await render(
			dedent`
				<script>
					import { TabGroup, Tab } from '@ogygia/content';
				</script>

				<TabGroup group="pm"><Tab label="npm">hi</Tab></TabGroup>
			`
		);
		// TabGroup is a plain component — the author import stays a plain barrel, never split or marked
		expect(code).toMatch(/import \{ TabGroup, Tab \} from '@ogygia\/content';/);
		expect(code).not.toContain('ogygia/content/tab-group');
		expect(code).not.toMatch(/with \{/);
	});

	it('author import + ::: syntax → not double-injected', async () => {
		const code = await render(
			[
				'<script>',
				"\timport { TabGroup, Tab } from '@ogygia/content';",
				'</script>',
				'',
				'<TabGroup group="pm"><Tab label="npm">hi</Tab></TabGroup>',
				'',
				CODE_GROUP
			].join('\n')
		);
		// the author already imports the pair → the `:::` pass must not inject a second barrel import
		expect(code.match(/import \{ TabGroup, Tab \} from '@ogygia\/content';/g)).toHaveLength(1);
	});

	it('an import inside a fenced code SAMPLE is not treated as a real import (the highlighter escapes it)', async () => {
		const code = await render(
			dedent`
				# T

				\`\`\`svelte
				<script>
					import { TabGroup, Tab } from '@ogygia/content';
				</script>
				\`\`\`
			`
		);
		expect(code).not.toContain('ogygia/content/tab-group');
	});

	it('leaves sibling barrel specifiers untouched (no split)', async () => {
		const code = await render(
			dedent`
				<script>
					import { Doc, TabGroup, Tab } from '@ogygia/content';
				</script>

				<TabGroup group="pm"><Tab label="npm">hi</Tab></TabGroup>
			`
		);
		expect(code).toMatch(/import \{ Doc, TabGroup, Tab \} from '@ogygia\/content';/);
		expect(code).not.toContain('ogygia/content/tab-group');
	});
});

describe('content preset dispatch (v3 config surface)', () => {
	it('routes a marker-tagged variant through the preset pipeline, unmarked through the default', async () => {
		const { bridge: islandBridge } = await import('../src/bridge.ts');
		const { ogygiaPresetPreprocess } = await import('../src/markdown/index.ts');
		const saved = {
			markdownConfig: islandBridge.markdownConfig,
			contentPresets: islandBridge.contentPresets,
			scan: islandBridge.scan
		};
		try {
			// Distinguishable per-preset setting: the fence wrapper class (depth-2 merge observable).
			islandBridge.markdownConfig = { wrapperClass: 'default-wrap' };
			islandBridge.contentPresets = { pg: { markdown: { wrapperClass: 'preset-wrap' } } };
			const pp = ogygiaPresetPreprocess();
			const doc = `${dedent`
				# Hi

				\`\`\`js
				let a = 1;
				\`\`\`
			`}\n`;

			const plain = await compiled(pp, { content: doc, filename: '/x/a.md' });
			expect(plain).toContain('default-wrap');
			expect(plain).not.toContain('preset-wrap');

			const variant = await compiled(pp, {
				content: `${doc}\n<!--og_preset:pg-->`,
				filename: '/x/a.md'
			});
			expect(variant).toContain('preset-wrap');
			expect(variant).not.toContain('default-wrap');
			// The marker never leaks into the compiled output.
			expect(variant).not.toContain('og_preset');
		} finally {
			islandBridge.markdownConfig = saved.markdownConfig;
			islandBridge.contentPresets = saved.contentPresets;
			islandBridge.scan = saved.scan;
		}
		// (two full preprocess pipelines, cold: 2.5 to 3.7 s on CI, past 5 s on a loaded runner)
	}, 30_000);

	it('unknown preset on a variant errors listing the configured names', async () => {
		const { bridge: islandBridge } = await import('../src/bridge.ts');
		const { ogygiaPresetPreprocess } = await import('../src/markdown/index.ts');
		const saved = {
			markdownConfig: islandBridge.markdownConfig,
			contentPresets: islandBridge.contentPresets,
			scan: islandBridge.scan
		};
		try {
			islandBridge.markdownConfig = {};
			islandBridge.contentPresets = { pg: { markdown: {} } };
			const pp = ogygiaPresetPreprocess();
			await expect(
				pp.markup?.({
					content: 'x\n<!--og_preset:nope-->',
					filename: '/x/a.md'
				}) as Promise<unknown>
			).rejects.toThrow(/unknown content preset 'nope'.*pg/);
		} finally {
			islandBridge.markdownConfig = saved.markdownConfig;
			islandBridge.contentPresets = saved.contentPresets;
			islandBridge.scan = saved.scan;
		}
	});
});

describe('prose as mdsvex 0.x wrote it', () => {
	const body = (code: string): string => code.slice(code.indexOf('</script>') + '</script>'.length);

	it('curls straight quotes and apostrophes and makes three dots an ellipsis, as main did', async () => {
		const c = await render(
			`It's the component's "best" day, and 'quoted' too... or so they say.\n`
		);
		expect(body(c)).toContain(
			'<p>It’s the component’s “best” day, and ‘quoted’ too… or so they say.</p>'
		);
	});

	it('hyphens stay as written: three as main left them, two not an em dash as main made them', async () => {
		const c = await render('A pause -- and --- another.\n');
		expect(body(c)).toContain('<p>A pause -- and --- another.</p>');
	});

	it.fails('mdsvex (https://github.com/pngwn/MDsveX/issues/1345): a Svelte block opened and closed on one line closes once, so Svelte compiles the page, as on main', async () => {
		const c = await compiled(ogygiaPreprocess(), {
			content: '{#each [1, 2] as i}<b>{i}</b>{/each}\n',
			filename: '/x/page.svx'
		});
		expect(body(c).match(/\{\/each\}/g)).toHaveLength(1);
		expect(() => compile(c, { generate: 'server', filename: 'page.svelte' })).not.toThrow();
	});

	it('a bare URL stays text, as the markdown docs say', async () => {
		const c = await render('See https://example.com here.\n');
		expect(body(c)).toContain('<p>See https://example.com here.</p>');
	});

	it('a trailing backslash breaks a line and two trailing spaces do not, as the markdown docs say', async () => {
		const c = await render(
			`${dedent`
			one${'  '}
			two\\
			three
		`}\n`
		);
		expect(body(c)).toContain(dedent`
			<p>one${'  '}
			two<br />
			three</p>
		`);
	});

	it('a footnote renders, with its list at the end of the page, as the markdown docs say', async () => {
		const c = await render(
			`${dedent`
			A note[^1].

			[^1]: The note.
		`}\n`
		);
		expect(body(c)).toContain('<a href="#fn-1" id="fnref-1" role="doc-noteref">1</a>');
		expect(body(c)).toContain('<section class="footnotes" role="doc-endnotes"');
	});

	it('a task list item is a plain li with its checkbox, as the markdown docs say', async () => {
		const c = await render(
			`${dedent`
			- [ ] todo
			- [x] done
		`}\n`
		);
		expect(body(c)).toContain('<li><input type="checkbox" disabled /> todo</li>');
		expect(body(c)).toContain('<li><input type="checkbox" checked disabled /> done</li>');
		expect(body(c)).not.toContain('task-list');
	});

	it('a tag that is no HTML element or imported component shows as text, as the markdown docs say', async () => {
		const c = await render('Use <Thing> and <x-widget> here.\n');
		expect(body(c)).toContain('<p>Use &lt;Thing&gt; and &lt;x-widget&gt; here.</p>');
	});

	it('markdown inside a raw a in a list item is read, as the markdown docs say', async () => {
		const c = await render('- <a href="/x">*hi* there</a>\n');
		expect(body(c)).toContain('<li><a href="/x"><strong>hi</strong> there</a></li>');
	});

	it('a heading keeps its plain-letter id while its outline text and permalink label curl, as main did', async () => {
		const c = await render(`## Don't "stop"\n`);
		expect(metadataOf(c).headings).toEqual([{ depth: 2, id: 'dont-stop', text: 'Don’t “stop”' }]);
		expect(body(c)).toContain('<h2 id="dont-stop" class="og-heading">Don’t “stop”<a');
	});

	it('an http or https link gets rel="nofollow", with its title kept, as main did', async () => {
		const c = await render(
			dedent`
				See [the site](https://svelte.dev), [titled](https://svelte.dev "Svelte"), [plain](http://example.com), [ref][svelte] and <https://example.com>.

				[svelte]: https://svelte.dev
			`
		);
		expect(body(c)).toContain(
			'<p>See <a href="https://svelte.dev" rel="nofollow">the site</a>, <a href="https://svelte.dev" title="Svelte" rel="nofollow">titled</a>, <a href="http://example.com" rel="nofollow">plain</a>, <a href="https://svelte.dev" rel="nofollow">ref</a> and <a href="https://example.com" rel="nofollow">https://example.com</a>.</p>'
		);
	});

	it('an overridden link slot gets rel="nofollow" for an external url too', async () => {
		const c = await compiled(ogygiaPreprocess({ overrides: true }), {
			content: 'See [the site](https://svelte.dev) and [a page](/docs/intro).\n',
			filename: '/x/page.md'
		});
		expect(c).toMatch(
			/<Og__Slot (?=[^>]*href="https:\/\/svelte\.dev")(?=[^>]*rel="nofollow")[^>]*>the site</
		);
		expect(c).toMatch(/<Og__Slot (?![^>]*rel=)[^>]*href="\/docs\/intro"[^>]*>a page</);
	});

	it('relative, hash, mailto and upper-case scheme links, code, fences and raw HTML stay as main wrote them', async () => {
		const c = await render(
			dedent`
				[a page](/docs/intro), [next](./next), [hash](#top), [mail](mailto:a@example.com), [up](HTTPS://EXAMPLE.COM).

				Code \`it's -- y...\` stays.

				\`\`\`js
				const s = 'it' + "s";
				\`\`\`

				<div>
				<a href="https://svelte.dev">raw</a>
				</div>
			`
		);
		const html = body(c);
		expect(html).toContain(
			'<p><a href="/docs/intro">a page</a>, <a href="./next">next</a>, <a href="#top">hash</a>, <a href="mailto:a@example.com">mail</a>, <a href="HTTPS://EXAMPLE.COM">up</a>.</p>'
		);
		expect(html).toContain("<p>Code <code>it's -- y...</code> stays.</p>");
		expect(html).toContain('<span class="tok string">&#39;it&#39;</span>');
		expect(html).toContain('<a href="https://svelte.dev">raw</a>');
	});
});
