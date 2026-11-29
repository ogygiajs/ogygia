// The Kit 3 fixture watched through Vite's builder API, whose first build fails: no app build hook
// runs again, so the last `buildApp` never comes, and the mended rebuild prerenders and adapts
// straight from Kit's watcher.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { marked_files } from '../e2e/marks.ts';
import { image_srcs, kit3_app, Kit3Watch } from './kit3-app.ts';

const BUILD_MS = 240_000;
const BUILDER = fileURLToPath(new URL('./kit3-builder.ts', import.meta.url));
const FAILED = 'the first build failed:';
const REFUSED = 'image_watch_rebuild';
const MENDED = '<h1>images, mended</h1>';

let app = '';
let watch: Kit3Watch | null = null;
let page = '';
let source = '';

beforeEach(() => {
	app = kit3_app();
	page = path.join(app, 'src/routes/+page.svelte');
	source = fs.readFileSync(page, 'utf8');
});

afterEach(async () => {
	await watch?.stop();
	fs.rmSync(app, { recursive: true, force: true });
});

async function broken_then_mended(broken: string, settled: (w: Kit3Watch) => boolean) {
	fs.writeFileSync(page, broken);
	const w = (watch = new Kit3Watch(app, [BUILDER]));
	await w.until(
		() => w.log.includes(FAILED),
		() => false
	);
	await new Promise((resolve) => setTimeout(resolve, 1500));
	fs.writeFileSync(page, source.replace('<h1>images</h1>', MENDED));
	await w.until(() => settled(w), undefined, 60_000);
	return w;
}

function marked(): string[] {
	const dirs = ['.svelte-kit/output/prerendered', 'build'].filter((dir) =>
		fs.existsSync(path.join(app, dir))
	);
	return marked_files(app, dirs).marked;
}

test(
	"on Kit 3, a mended rebuild after a first watched build that failed its prerender adapts, its pages naming the files the failed prerender's images were made into",
	async () => {
		await broken_then_mended(
			`${source}{(() => { throw new Error('no render') })()}\n`,
			(w) => w.adapted() >= 1
		);
		expect(fs.readFileSync(path.join(app, 'build/index.html'), 'utf8')).toContain(MENDED);
		const srcs = ['index.html', 'about.html'].flatMap((name) => image_srcs(app, name));
		expect(srcs.length).toBeGreaterThan(0);
		for (const src of srcs) {
			expect(src).toMatch(/^\/_app\/immutable\/og\//);
			expect(fs.existsSync(path.join(app, 'build', ...src.split('/')))).toBe(true);
		}
		expect(marked()).toEqual([]);
	},
	BUILD_MS
);

test(
	'on Kit 3, a mended rebuild after a first watched build that failed to compile publishes no marked page: it stops before the adapter, out loud',
	async () => {
		const w = await broken_then_mended(
			`${source}{#if}`,
			(now) => now.adapted() >= 1 || now.log.includes(REFUSED)
		);
		expect(marked()).toEqual([]);
		expect(w.log).toContain(REFUSED);
		expect(fs.existsSync(path.join(app, 'build'))).toBe(false);
	},
	BUILD_MS
);
