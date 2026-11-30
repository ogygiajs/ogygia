import fs from 'node:fs';
import path from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { remove_dir } from './remove-dir.ts';

const run = await vi.hoisted(async () => {
	const { default: fs } = await import('node:fs');
	const { default: os } = await import('node:os');
	const { default: path } = await import('node:path');
	const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'og-image-run-refused-'));
	const handoff = {
		store: path.join(dir, 'store'),
		minted: path.join(dir, 'run', 'minted.txt'),
		mark: '//a1b2c3d4e5f6.ogygia.invalid',
		root: dir,
		remote: ''
	};
	process.env.__OGYGIA_IMAGE_BUILD = JSON.stringify(handoff);
	return { ...handoff, dir };
});

vi.mock('virtual:ogygia-image/sources', () => ({
	default: { '/src/lib/harbor dusk.jpg': '/shop/_app/immutable/assets/harbor%20dusk.Ab12.jpg' },
	remote: []
}));
vi.mock('virtual:ogygia-image/config', () => ({
	default: { paths: { base: '/shop', assets: '', app_dir: '_app' } }
}));
vi.mock('$app/environment', () => ({ building: true, dev: false }));
vi.mock('$app/server', () => ({
	read: () => {
		throw new Error('not read in this test');
	}
}));

const said: string[] = [];
vi.spyOn(console, 'warn').mockImplementation((m: unknown) => void said.push(String(m)));

const { default: server } = await import('../src/server.ts');
const { mint } = await import('../src/recipe.ts');
const { ctx } = startPlugin(server, { name: '@ogygia/image' });

afterAll(() => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	remove_dir(run.dir);
});

test("Kit's prerender handed a notes file outside the image's runs folders names its files by signed URLs, notes nothing and makes no folder there, and says so once", async () => {
	await server.request!(ctx(new Request('https://example.com/')));
	const recipe = {
		id: 'h1',
		src: '/shop/_app/immutable/assets/harbor%20dusk.Ab12.jpg',
		width: 320,
		height: 213,
		format: 'avif' as const
	};
	const url = mint(recipe, false);
	mint({ ...recipe, width: 640, height: 427 }, false);
	await server.request!(ctx(new Request('https://example.com/blog/a')));
	expect(url?.startsWith('/shop/__ogygia__/i/')).toBe(true);
	expect(fs.existsSync(path.dirname(run.minted))).toBe(false);
	expect(fs.readdirSync(run.dir)).toEqual([]);
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(/\/e\/image_run_refused/);
});
