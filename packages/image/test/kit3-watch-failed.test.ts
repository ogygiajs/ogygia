// The Kit 3 fixture built through Vite's builder API. Watched, its first build fails: no app build
// hook runs again, so the last `buildApp` never comes, and the mended rebuild prerenders and adapts
// straight from Kit's watcher. Not watched, the one builder is asked for an app build again.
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
	"on Kit 3, one builder asked again after another plugin's closeBundle failed, and again after its adapter failed with a worker kept, publishes its pages",
	async () => {
		changed(
			'vite.config.ts',
			'export default',
			dedent`
				let closed = 0;
				let adapts = 0;

				const fails = {
					name: 'fails-once',
					closeBundle() {
						if (closed++ === 0) throw new Error('no close');
					},
					buildApp: {
						order: 'post' as const,
						async handler() {
							const { Worker } = await import('node:worker_threads');
							new Worker('setInterval(() => {}, 1000)', { eval: true });
						}
					}
				};

				export default
			`
		);
		changed('vite.config.ts', 'ogygia(),', 'fails, ogygia(),');
		changed(
			'vite.config.ts',
			'builder.writeClient(PAGES);',
			`if (adapts++ === 0) throw new Error('no adapt'); builder.writeClient(PAGES);`
		);
		const w = (watch = new Kit3Watch(app, [BUILDER, 'again']));
		await w.until(
			() => w.log.includes('third re'),
			() => false,
			60_000
		);
		expect(w.log).toMatch(/first rejected: [\s\S]*no close/);
		expect(w.log).toMatch(/second rejected: [\s\S]*no adapt/);
		expect(w.log).toContain('third resolved');
		expect_published();
	},
	BUILD_MS
);
