import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { compile, type ParsePlugin } from 'mdsvex/compile';
import { dedent } from '@ogygia/core/plugin/utils';
import { EXTENSION_API, markdown_extension } from '../src/vite/markdown.ts';
import { image } from '../src/vite/index.ts';
import { url_of_remote_src } from '../src/vite/remote.ts';

let dir: string;
let post: string;
beforeAll(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-md-'));
	for (const name of ['harbor.jpg', 'my photo.jpg', 'café.jpg', 'cover.jpg'])
		fs.writeFileSync(path.join(dir, name), '');
	post = path.join(dir, '+post.md');
});

type Extension = NonNullable<ReturnType<typeof markdown_extension>>;

/** The extension `image()` offers content. */
function bridge(width?: number, prose?: boolean, animated?: string): Extension {
	return markdown_extension({
		...(width === undefined && animated === undefined
			? {}
			: {
					markdown: { ...(width === undefined ? {} : { width }), ...(animated ? { animated } : {}) }
				}),
		presets: {
			...(prose ? { prose: { width: 720 } } : {}),
			...(animated ? { [animated]: { width: 240, sizes: '33vw' } } : {})
		}
	})!;
}

/** mdsvex 1.x's compile of `md` with the extension's parse plugin, then `finish` on its output. */
function render(
	md: string,
	b: Extension = bridge(),
	filename = post
): { body: string; lines: string[]; files: string[] } {
	const out = compile(md, {
		filename,
		highlight: false,
		parse_plugins: b.parse as unknown as ParsePlugin[]
	});
	const done = b.finish(out.code, filename);
	return { body: done.code, lines: done.lines, files: done.files };
}

/** mdsvex's module script for a document with this frontmatter, through `finish`. */
function frontmatter(data: Record<string, unknown>): { code: string; lines: string[] } {
	const code = dedent`
		<script context="module">
			export const metadata = ${JSON.stringify(data)};
		</script>
		<p>x</p>
	`;
	const done = bridge().finish(code, post);
	return { code: done.code, lines: done.lines };
}

describe('frontmatter images', () => {
	test('a ./ path to an image becomes a descriptor import, in place in the metadata', () => {
		const { code, lines } = frontmatter({ title: 'T', cover: './cover.jpg' });
		expect(lines).toEqual(['import __og_fm_image_0 from "./cover.jpg?og-image";']);
		expect(code).toContain('export const metadata = {"title":"T","cover":__og_fm_image_0};');
	});

	test('nested and listed paths become descriptors too', () => {
		const { code } = frontmatter({ gallery: ['./harbor.jpg', { src: './cover.jpg' }] });
		expect(code).toContain('{"gallery":[__og_fm_image_0,{"src":__og_fm_image_1}]}');
	});

	test('a value with no ./ or ../ prefix stays a string, even when it ends in an image extension', () => {
		const data = { share: 'images/share.png', diagram: 'diagram.png', site: '/og.png' };
		const { code, lines } = frontmatter(data);
		expect(lines).toEqual([]);
		expect(code).toContain(JSON.stringify(data));
	});

	test('a ./ or ../ path to a missing image fails the build, naming it', () => {
		expect(() => frontmatter({ cover: '../gone.jpg' })).toThrow(/'\.\.\/gone\.jpg' does not exist/);
	});

	test('a frontmatter path is a file path: a % in it is not an escape', () => {
		fs.writeFileSync(path.join(dir, '100%.jpg'), '');
		const { lines } = frontmatter({ cover: './100%.jpg' });
		expect(lines).toEqual(['import __og_fm_image_0 from "./100%.jpg?og-image";']);
	});

	test('mdsvex 1.x writes its frontmatter where finish reads it', () => {
		const { body, lines } = render(dedent`
			---
			cover: ./cover.jpg
			---

			Hi.
		`);
		expect(lines).toEqual(['import __og_fm_image_0 from "./cover.jpg?og-image";']);
		expect(body).toContain('export const metadata = {"cover":__og_fm_image_0};');
	});
});

test('finish names every image file a post shows, body and frontmatter, so a kept compile of the post is checked again once one is gone', () => {
	const { files } = render(dedent`
		---
		cover: ./cover.jpg
		---

		![](./my%20photo.jpg)
	`);
	expect([...files].sort()).toEqual(
		[path.join(dir, 'cover.jpg'), path.join(dir, 'my photo.jpg')].sort()
	);
});

describe('markdown body images', () => {
	test('a local image renders through <Og__Img>, imported under the og-image query', () => {
		const { body, lines } = render('![A harbor](./harbor.jpg)\n');
		expect(body).toContain('<Og__Img alt="A harbor" of={__og_md_image_0}></Og__Img>');
		expect(lines).toContain(`import Og__Img from '@ogygia/image/Img.svelte';`);
		expect(lines).toContain('import __og_md_image_0 from "./harbor.jpg?og-image";');
	});

	test('markdown.width rides as the image width; the source import carries no width', () => {
		const { body, lines } = render('![](harbor.jpg)\n', bridge(720));
		expect(body).toContain('width={720}');
		expect(lines.at(-1)).toBe('import __og_md_image_0 from "./harbor.jpg?og-image";');
	});

	test('a prose preset, when the config has one, is how a body image is shown', () => {
		const { body } = render('![](./harbor.jpg)\n', bridge(720, true));
		expect(body).toContain('preset="prose"');
		expect(body).not.toContain('width=');
	});

	test('with markdown.animated, a moving source takes that preset and a still one the prose preset', () => {
		const { body } = render('![](./harbor.jpg)\n', bridge(undefined, true, 'motion'));
		expect(body).toContain('preset={__og_md_image_0.animated ? "motion" : "prose"}');
		expect(body).not.toContain('width=');
	});

	test('with markdown.animated and markdown.width, the width is a still image’s only, so the preset’s width reaches a moving one', () => {
		const { body } = render('![](./harbor.jpg)\n', bridge(720, false, 'motion'));
		expect(body).toContain('preset={__og_md_image_0.animated ? "motion" : undefined}');
		expect(body).toContain('width={__og_md_image_0.animated ? undefined : 720}');
	});

	test('with markdown.animated alone, a still image is as wide as itself', () => {
		const { body } = render('![](./harbor.jpg)\n', bridge(undefined, false, 'motion'));
		expect(body).toContain('preset={__og_md_image_0.animated ? "motion" : undefined}');
		expect(body).not.toContain('width=');
	});

	test('alt and title text cannot close the attribute or open an expression', () => {
		const { body } = render('![He said "hi" \\{x\\} \\<b>](./harbor.jpg "a & b }")\n');
		expect(body).toContain('alt="He said &quot;hi&quot; &#123;x&#125; &lt;b>"');
		expect(body).toContain('title="a &amp; b &#125;"');
	});

	test('a name with a space is imported by its real name, not its URL-encoded one', () => {
		const { lines } = render('![](./my%20photo.jpg)\n');
		expect(lines).toContain('import __og_md_image_0 from "./my photo.jpg?og-image";');
	});

	test('a non-ASCII name is imported by its real name, not its URL-encoded one', () => {
		const { lines } = render('![](./caf%C3%A9.jpg)\n');
		expect(lines).toContain('import __og_md_image_0 from "./café.jpg?og-image";');
	});

	test('a path whose escapes are not UTF-8 fails with a coded message, not a URIError', () => {
		expect(() => render('![](./a%FF.jpg)\n')).toThrow(/image_path_malformed|could not be decoded/);
	});

	test('a missing local image fails the build, naming it', () => {
		expect(() => render('![](./nope.jpg)\n')).toThrow(/'\.\/nope\.jpg' does not exist/);
	});

	test('a raw HTML <img> naming a local file fails the build, pointing at ![]()', () => {
		for (const value of [
			'<img src="./harbor.jpg" alt="x">',
			"<p><img alt='y' src=harbor.jpg /></p>"
		]) {
			expect(() => render(`${value}\n`)).toThrow(/!\[alt\]\(/);
		}
	});

	test('a script, a code block or an expression that mentions an <img> of a local file is not refused', () => {
		const page = dedent`
			<script>
				const sample = '<img src="./harbor.jpg">';
			</script>

			\`\`\`html
			<img src="./harbor.jpg">
			\`\`\`

			Write \`<img src="./harbor.jpg">\` as ![alt](./harbor.jpg).

			{'<img src="./harbor.jpg">'} is a string.
		`;
		expect(() => render(`${page}\n`)).not.toThrow();
	});

	test('a page that writes og_image_spec="…" as text renders it as text, never as an image', () => {
		const { body, lines } = render(
			'A tag <b og_image_spec="Li9oYXJib3IuanBn">x</b> and the text og_image_spec="Li9oYXJib3IuanBn".\n'
		);
		expect(body).not.toContain('__og_md_image');
		expect(lines).toEqual([]);
	});

	test('a raw HTML <img> of a remote or site-absolute file is left alone', () => {
		const value = '<img src="https://example.com/a.jpg"><img src="/static/a.jpg">';
		const { body } = render(`${value}\n`);
		expect(body).toContain(value);
	});

	test('a remote or site-absolute image is left as a plain <img>', () => {
		for (const src of ['https://example.com/a.jpg', '/static/a.jpg']) {
			const { body, lines } = render(`![](${src})\n`);
			expect(body).toContain(`<img src="${src}"`);
			expect(lines).toEqual([]);
		}
	});

	test('a body image and a frontmatter URL on a listed host become descriptors; an unlisted one stays plain', () => {
		const ext = markdown_extension({ remote: { hosts: ['images.example.com'] } })!;
		const listed = render('![A](https://images.example.com/a.jpg)\n', ext);
		expect(listed.body).toMatch(/<Og__Img alt="A" of=\{__og_md_image_0\}/);
		const other = render('![](https://cdn.other.com/a.jpg)\n', ext);
		expect(other.body).toContain('<img src="https://cdn.other.com/a.jpg"');

		const code = `export const metadata = {"cover":"https://images.example.com/c.jpg","link":"https://cdn.other.com/c.jpg"};\n`;
		const out = ext.finish(code, post);
		expect(out.code).toContain(
			'export const metadata = {"cover":__og_fm_image_0,"link":"https://cdn.other.com/c.jpg"};'
		);
		const spec = /import __og_fm_image_0 from "([^"?]+)\?og-image"/.exec(out.lines.join('\n'))![1]!;
		expect(url_of_remote_src(spec)).toBe('https://images.example.com/c.jpg');
		expect(out.files).toEqual([]);
	});

	test('image() offers the extension on its Vite plugin api, and markdown: false offers none', () => {
		const offer = (o: Parameters<typeof image>[0]) =>
			image(o)
				.map((p) => (p.api as Record<string, unknown> | undefined)?.[EXTENSION_API])
				.filter(Boolean);
		expect(offer({})).toHaveLength(1);
		expect(offer({ markdown: false })).toEqual([]);
	});

	test('a markdown snippet (no file of its own) naming a local image fails with its own code, not image_not_found', () => {
		expect(() => render('![](./harbor.jpg)\n', bridge(), 'og-md-snippet.md')).toThrow(
			/image_markdown_no_file/
		);
	});
});
