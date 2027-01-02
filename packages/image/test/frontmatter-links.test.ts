// A frontmatter URL on a listed host is an image only when the host answers with one: `source:` may
// link a PDF or a page there, and that value stays the string it was written as.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { ResolvedConfig } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { image } from '../src/vite/index.ts';
import { EXTENSION_API, type ImageMarkdownExtension } from '../src/vite/markdown.ts';
import { app_with_sharp, make_images } from './fixtures.ts';
import { remove_dir } from './remove-dir.ts';

let host: http.Server;
let origin: string;
let root: string;
const asked: string[] = [];

beforeAll(async () => {
	const jpg = fs.readFileSync((await make_images()).jpg);
	root = app_with_sharp(fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-links-')));
	host = http.createServer((req, res) => {
		asked.push(req.url!);
		const answer = (status: number, type: string, body: string | Buffer): void => {
			res.writeHead(status, { 'content-type': type });
			res.end(body);
		};
		if (req.url === '/media/42') answer(200, 'image/jpeg', jpg);
		else if (req.url === '/gone') answer(404, 'text/html', 'gone');
		else answer(200, 'text/html', '<p>a page</p>');
	});
	await new Promise<void>((done) => host.listen(0, '127.0.0.1', done));
	origin = `http://127.0.0.1:${(host.address() as AddressInfo).port}`;
});

afterAll(() => {
	host.close();
	remove_dir(root);
});

async function module_of(value: string): Promise<string> {
	const plugins = image({ remote: { hosts: [origin] } });
	const loader = plugins.find((p) => p.name === '@ogygia/image:load')!;
	await (loader.configResolved as (c: unknown) => unknown)({
		root,
		command: 'serve',
		build: { outDir: path.join(root, 'out') },
		define: { __SVELTEKIT_APP_DIR__: '"_app"' }
	} as unknown as ResolvedConfig);
	const ext = (loader.api as Record<string, ImageMarkdownExtension>)[EXTENSION_API]!;
	const post = path.join(root, 'src/post.md');
	const { lines, metadata } = ext.finish('<p>x</p>', post, { source: value });
	expect(metadata).toEqual({ source: '__og_fm_image_0' });
	const spec = /from "([^"]+)"/.exec(lines[0]!)![1]!;
	const id = await (loader.resolveId as (id: string, from: string) => Promise<string>)(spec, post);
	const load = loader.load as (this: unknown, id: string) => Promise<string>;
	return load.call({ addWatchFile: () => {} }, id);
}

test('a link to a page or a PDF on a listed host stays the string it was written as', async () => {
	for (const value of [`${origin}/post.pdf`, `${origin}/about us`, origin])
		expect(await module_of(value)).toBe(`export default ${JSON.stringify(value)};\n`);
});

test('a URL with no image extension that answers with an image is a descriptor', async () => {
	expect(await module_of(`${origin}/media/42`)).toMatch(/^import __src from .*"width":/s);
});

test('a URL named as an image that answers with a page fails the build', async () => {
	await expect(module_of(`${origin}/cover.jpg`)).rejects.toThrow(
		/not an image: content-type text\/html[\s\S]*image_remote_failed/
	);
});

test('a URL with no image extension the host does not answer for fails the build', async () => {
	await expect(module_of(`${origin}/gone`)).rejects.toThrow(/status 404[\s\S]*image_remote_failed/);
});

test('one link named twice is asked for once', async () => {
	asked.length = 0;
	await Promise.all([module_of(`${origin}/twice`), module_of(`${origin}/twice`)]);
	expect(asked).toEqual(['/twice']);
});
