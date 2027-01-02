// A live share card shown in `<Img>` by an app whose encoders make no file at the endpoint
// (`vercel()` alone): each file it asks for is the card's own PNG, the one file that server draws.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { sharp, vercel } from '../src/vite/encoder.ts';
import { image } from '../src/vite/index.ts';
import { app_with_sharp } from './fixtures.ts';

vi.mock('virtual:ogygia-image/sources', () => ({ default: {}, remote: [] }));
vi.mock('virtual:ogygia-image/config', () => ({
	default: {
		formats: ['avif', 'webp'],
		breakpoints: [320, 640],
		presets: {},
		paths: { base: '', assets: '', app_dir: '_app' },
		warmed: true,
		cards: false
	}
}));
vi.mock('$app/environment', () => ({ building: false, dev: false }));
vi.mock('$app/server', () => ({ read: () => new Response() }));

const { startPlugin } = await import('@ogygia/core/plugin/testing');
const { default: server } = await import('../src/server.ts');
const { card } = await import('../src/card.ts');
const { getImage } = await import('../src/render.ts');

startPlugin(server, { name: '@ogygia/image' });

const share = card({
	card: 'Share0000',
	file: 'src/lib/Share.svelte',
	digest: 'd1',
	width: 1200,
	height: 630,
	fonts: [],
	html: () => Promise.resolve('')
});

test('every file of it is its own PNG', () => {
	const of = share({ title: 'Harbor' });
	expect(of.src).toMatch(/^\/__ogygia__\/i\/[\w-]+\/c[\w-]+-1200x630\/\.card\/.+\.png$/);
	const laid = getImage(of, { width: 600 });
	const urls = [laid.srcset!, ...laid.sources.map((s) => s.srcset)].flatMap((set) =>
		set.split(', ').map((c) => c.split(' ')[0])
	);
	expect([...new Set([laid.src, ...urls])]).toEqual([of.src]);
	expect(getImage(of, { formats: ['webp'] }).src).toBe(of.src);
});

test('the plugin says so to a build with vercel() alone, and to no dev server or other encoder list', async () => {
	const config_of = async (
		encoder: NonNullable<Parameters<typeof image>[0]>['encoder'],
		command: 'build' | 'serve'
	): Promise<Record<string, unknown>> => {
		const loader = image({ encoder }).find((p) => p.name === '@ogygia/image:load')!;
		const root = app_with_sharp(fs.mkdtempSync(path.join(os.tmpdir(), 'og-card-config-')));
		await (loader.configResolved as (c: unknown) => Promise<void>).call(
			{},
			{
				command,
				root,
				build: { ssr: true, outDir: 'out' },
				define: {
					__SVELTEKIT_APP_DIR__: '"_app"',
					__SVELTEKIT_ADAPTER_NAME__: '"@sveltejs/adapter-vercel"'
				}
			}
		);
		const code = await (loader.load as (id: string) => Promise<string>).call(
			{},
			'\0virtual:ogygia-image/config'
		);
		return JSON.parse(/export default (.*);/.exec(code)![1]!) as Record<string, unknown>;
	};
	expect((await config_of(vercel(), 'build')).cards).toBe(false);
	expect(await config_of(vercel(), 'serve')).not.toHaveProperty('cards');
	expect(await config_of([vercel(), sharp()], 'build')).not.toHaveProperty('cards');
});
