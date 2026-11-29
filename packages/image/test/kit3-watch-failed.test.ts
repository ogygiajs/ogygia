// The Kit 3 fixture built through Vite's builder API. Watched, its first build fails: no app build
// hook runs again, so the last `buildApp` never comes, and the mended rebuild prerenders and adapts
// straight from Kit's watcher. Not watched, the one builder is asked for an app build while another
// of it runs.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dedent } from '@ogygia/core/contract';
import { afterEach, beforeEach, expect, test as vitest_test } from 'vitest';
import { marked_files } from '../e2e/marks.ts';
import { image_srcs, kit3_app, Kit3Watch } from './kit3-app.ts';
import { remove_dir } from './remove-dir.ts';

// The e2e job runs this file with every browser's suite, and no browser opens here: one run is enough.
const BROWSERS = process.env.OGYGIA_BROWSERS ?? 'chromium';
const test = vitest_test.skipIf(!BROWSERS.split(',').includes('chromium'));

const BUILD_MS = 240_000;
const BUILDER = fileURLToPath(new URL('./kit3-builder.ts', import.meta.url));
const FAILED = 'the first build failed:';
const REFUSED = 'image_watch_rebuild';
// Few and small files: what is made of an image is not what these builds are for.
const CHEAP = "image({ formats: ['webp'], breakpoints: [320],";
const MENDED = '<h1>images, mended</h1>';

let app = '';
let watch: Kit3Watch | null = null;
let page = '';
let source = '';

beforeEach(() => {
	watch = null;
	app = kit3_app();
	page = path.join(app, 'src/routes/+page.svelte');
	source = fs.readFileSync(page, 'utf8');
	changed('vite.config.ts', 'image({ presets: {', `${CHEAP} presets: {`);
});

afterEach(async () => {
	await watch?.stop();
	if (app) remove_dir(app);
});

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1500));

async function broken(text: string): Promise<Kit3Watch> {
	fs.writeFileSync(page, text);
	const w = (watch = new Kit3Watch(app, [BUILDER]));
	await w.until(
		() => w.log.includes(FAILED),
		() => false
	);
	await settled();
	return w;
}

function mend(): void {
	fs.writeFileSync(page, source.replace('<h1>images</h1>', MENDED));
}

function changed(file: string, from: string, to: string): void {
	const at = path.join(app, file);
	const was = fs.readFileSync(at, 'utf8');
	expect(was).toContain(from);
	fs.writeFileSync(
		at,
		was.replace(from, () => to)
	);
}

function cms_page(origin: string): string {
	changed('vite.config.ts', CHEAP, `${CHEAP} remote: { hosts: [${JSON.stringify(origin)}] },`);
	const route = path.join(app, 'src/routes/cms');
	fs.mkdirSync(route);
	const cover = JSON.stringify(`${origin}/gone.jpg`);
	const load = path.join(route, '+page.server.ts');
	fs.writeFileSync(
		load,
		dedent`
			import { remoteImage } from '@ogygia/image';

			export const load = () => ({ cover: remoteImage(${cover}, { width: 1800, height: 1000, alt: 'A cover' }) });
		`
	);
	fs.writeFileSync(
		path.join(route, '+page.svelte'),
		dedent`
			<script lang="ts">
				import { Img } from '@ogygia/image';

				let { data } = $props();
			</script>

			<Img of={data.cover} width={400} alt={data.cover.alt!} />
		`
	);
	return load;
}

function marked(): string[] {
	const dirs = ['.svelte-kit/output/prerendered', 'build'].filter((dir) =>
		fs.existsSync(path.join(app, dir))
	);
	return marked_files(app, dirs).marked;
}

function expect_published(): void {
	const srcs = ['index.html', 'about.html'].flatMap((name) => image_srcs(app, name));
	expect(srcs.length).toBeGreaterThan(0);
	for (const src of srcs) {
		expect(src).toMatch(/^\/_app\/immutable\/og\//);
		expect(fs.existsSync(path.join(app, 'build', ...src.split('/')))).toBe(true);
	}
	expect(marked()).toEqual([]);
}

test(
	'on Kit 3, after a first watched build that failed its prerender and named an image no host has, a page no longer prerendered leaves nothing marked: the mended rebuild adapts, its pages naming the files the failed prerender named',
	async () => {
		const host = http.createServer((_, res) => res.writeHead(404).end());
		await new Promise<void>((resolve) => host.listen(0, '127.0.0.1', resolve));
		try {
			const load = cms_page(`http://127.0.0.1:${(host.address() as AddressInfo).port}`);
			const w = await broken(`${source}{(() => { throw new Error('no render') })()}\n`);
			expect(fs.existsSync(path.join(app, '.svelte-kit/output/prerendered/pages/cms.html'))).toBe(
				true
			);
			fs.writeFileSync(load, `export const prerender = false;\n${fs.readFileSync(load, 'utf8')}`);
			await w.until(
				() => w.log.includes('image_unsettled'),
				() => false
			);
			await settled();
			mend();
			await w.until(() => w.adapted() >= 1, undefined, 60_000);
			expect(fs.readFileSync(path.join(app, 'build/index.html'), 'utf8')).toContain(MENDED);
			expect_published();
			expect(fs.existsSync(path.join(app, 'build/cms.html'))).toBe(false);
		} finally {
			await new Promise((resolve) => host.close(resolve));
		}
	},
	BUILD_MS
);

test(
	'on Kit 3, a mended rebuild after a first watched build that failed to compile publishes no marked page: it stops before the adapter, out loud',
	async () => {
		const w = await broken(`${source}{#if}`);
		mend();
		await w.until(() => w.adapted() >= 1 || w.log.includes(REFUSED), undefined, 60_000);
		expect(marked()).toEqual([]);
		expect(w.log).toContain(REFUSED);
		expect(fs.existsSync(path.join(app, 'build'))).toBe(false);
	},
	BUILD_MS
);

test(
	'on Kit 3, an app build asked of one builder while another of it prerenders or adapts is refused out loud; the first publishes its own pages, unmarked, and one asked after it is over does too',
	async () => {
		fs.writeFileSync(
			path.join(app, 'src/routes/about/+page.server.ts'),
			dedent`
				import fs from 'node:fs';

				export const load = async () => {
					fs.writeFileSync('rendering', '');
					for (let i = 0; i < 400 && !fs.existsSync('rendering-on'); i++)
						await new Promise((resolve) => setTimeout(resolve, 25));
				};
			`
		);
		changed('vite.config.ts', 'adapt(builder) {', 'async adapt(builder) {');
		changed(
			'vite.config.ts',
			'builder.writePrerendered(PAGES);',
			dedent`
				fs.writeFileSync('adapting', '');
				for (let i = 0; i < 400 && !fs.existsSync('adapting-on'); i++)
					await new Promise((resolve) => setTimeout(resolve, 25));
				builder.writePrerendered(PAGES);
			`
		);
		const w = (watch = new Kit3Watch(app, [BUILDER, 'overlap']));
		const said = (name: string): string | undefined =>
			w.log.split('\n').find((line) => line.startsWith(`${name} re`));
		await w.until(
			() => said('first') !== undefined && said('while rendering') !== undefined,
			() => false,
			60_000
		);
		expect(said('while rendering')).toMatch(/rejected/);
		expect(said('while adapting')).toMatch(/rejected/);
		expect(w.log.split('/e/image_build_running').length - 1).toBe(2);
		expect(said('first')).toBe('first resolved');
		expect_published();
		fs.rmSync(path.join(app, 'build/index.html'));
		fs.writeFileSync(path.join(app, 'read'), '');
		await w.until(
			() => said('after') !== undefined,
			() => false,
			60_000
		);
		expect(said('after')).toBe('after resolved');
		expect_published();
	},
	BUILD_MS
);
