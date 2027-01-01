import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Plugin } from 'vite';
import { dedent } from '@ogygia/core/plugin/utils';
import { content, preprocess } from '@ogygia/content/vite';
import { image } from '../src/vite/index.ts';
import { remove_dir } from './remove-dir.ts';

/** A Vite plugin's `configResolved` hook as a plain call. */
function config_resolved(plugin: Plugin | undefined): (config: object) => unknown {
	const found = plugin?.configResolved;
	if (!found) throw new Error(`${plugin?.name ?? 'the plugin'} has no configResolved hook`);
	const run = typeof found === 'function' ? found : found.handler;
	return (config) => Reflect.apply(run, {}, [config]);
}

let dir: string;
let post: string;
beforeAll(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-md-meta-'));
	fs.writeFileSync(path.join(dir, 'cover.jpg'), '');
	post = path.join(dir, '+post.md');
	const checks = content({ markdown: {} }).find((p) => p.name === 'ogygia:content-checks');
	config_resolved(checks)({ plugins: image() });
});

afterAll(() => {
	remove_dir(dir);
});

async function compile(md: string): Promise<string> {
	const [pp] = preprocess();
	const out = await pp?.markup?.({ content: md, filename: post });
	if (!out) throw new Error(`the preprocessor passed over ${post}`);
	return out.code;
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
