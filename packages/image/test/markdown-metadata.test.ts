import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import type { Plugin } from 'vite';
import { dedent } from '@ogygia/core/plugin/utils';
import { content, preprocess } from '@ogygia/content/vite';
import { image } from '../src/vite/index.ts';

let post: string;
beforeAll(() => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-md-meta-'));
	fs.writeFileSync(path.join(dir, 'cover.jpg'), '');
	post = path.join(dir, '+post.md');
	const checks = content({ markdown: {} }).find((p) => p.name === 'ogygia:content-checks');
	(checks as Plugin & { configResolved: (c: object) => void }).configResolved({
		plugins: image()
	});
});

async function compile(md: string): Promise<string> {
	const [pp] = preprocess();
	const out = await pp!.markup!({ content: md, filename: post });
	return (out as { code: string }).code;
}

test('a body link to a local image stays a link in metadata.links, not an image import', async () => {
	const code = await compile(dedent`
		---
		title: T
		---

		See [the photo](./not-here.png).
	`);
	expect(code).toContain('"href":"./not-here.png"');
});

test('a frontmatter value with </script> stays escaped on a page with a frontmatter image', async () => {
	const code = await compile(dedent`
		---
		title: "a </script> b"
		cover: ./cover.jpg
		---

		Hi.
	`);
	expect(code).toContain('__og_fm_image_0');
	expect(code).not.toContain('a </script> b');
});
