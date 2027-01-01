// The build's end: every file the build makes (a warmed preset's, a prerendered page's) is written
// under the app folder by its recipe, and each prerendered page's marked URLs point at them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import crypto from 'node:crypto';
import { BroadcastChannel } from 'node:worker_threads';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { card_id } from '../src/card.ts';
import type { RenderConfig } from '../src/config.ts';
import { build_handoff, type EndedRun, type Served } from '../src/handoff.ts';
import {
	b64url_encode,
	recipe_file,
	recipe_path,
	recipe_tail,
	type Recipe
} from '../src/recipe.ts';
import { remoteImage } from '../src/remote-image.ts';
import { built_channel, FileStore, note_built, note_origin } from '../src/store.ts';
import {
	drop_run,
	handoff_for,
	late_run,
	remove_marked,
	start_run,
	write_built
} from '../src/vite/build-files.ts';
import { id_of, make_images } from './fixtures.ts';
import { open_run } from './open-run.ts';
import { remove_dir } from './remove-dir.ts';

vi.hoisted(() => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
});

const CFG: RenderConfig = {
	formats: ['avif', 'webp'],
	breakpoints: [320, 640],
	presets: { thumb: { width: 100, aspect: '1/1', formats: ['webp'] } },
	paths: { base: '', assets: '', app_dir: '_app' },
	warmed: true
};

let jpg = '';
let id = '';
beforeAll(async () => {
	jpg = (await make_images()).jpg;
	id = await id_of(jpg);
});

const random_digest = (): string => crypto.randomUUID();

function ended(): EndedRun {
	const held = build_handoff();
	if (held?.kind !== 'ended') throw new Error(`the environment holds no ended run: ${held?.kind}`);
	return held;
}

function output(page: string): string {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-out-'));
	fs.mkdirSync(path.join(out, 'client', '_app', 'immutable', 'assets'), { recursive: true });
	fs.copyFileSync(jpg, path.join(out, 'client', '_app', 'immutable', 'assets', 'h.Ab12.jpg'));
	fs.mkdirSync(path.join(out, 'prerendered', 'pages'), { recursive: true });
	fs.writeFileSync(path.join(out, 'prerendered', 'pages', 'index.html'), page);
	return out;
}

test("a late end (a Kit 3 watch rebuild) hands its prerender the last build's renamed sources, so a page finds the files the last build named by bytes", async () => {
	const handoff = await open_run();
	const out = output('<img src="/_app/immutable/og/url-64x43.webp">');
	const names = new Map([['url', 'bytes']]);
	await write_built({ ...handoff, mark: '' }, CFG, [], out, undefined, undefined, names, true);
	expect(fs.readFileSync(path.join(out, 'prerendered', 'pages', 'index.html'), 'utf8')).toBe(
		'<img src="/_app/immutable/og/bytes-64x43.webp">'
	);
	expect(ended()).toMatchObject({ late: true, renamed: { url: 'bytes' } });
	delete process.env.__OGYGIA_IMAGE_BUILD;
	remove_dir(out);
});

test('an ended run and a served one hold no notes path and no mark, so ending one again, or deleting its folder, does not compile', async () => {
	const out = output('<p>no image</p>');
	await write_built(await open_run(), CFG, [], out);
	const held = [ended(), await handoff_for(false)];
	process.env.__OGYGIA_IMAGE_BUILD = JSON.stringify({ store: 'store', minted: '' });
	const served = build_handoff();
	expect(served?.kind).toBe('served');
	for (const run of [...held, served]) {
		expect(run).not.toHaveProperty('minted');
		expect(run).not.toHaveProperty('mark');
	}
	const again = (run: EndedRun | Served): unknown => [
		// @ts-expect-error -- an ended run cannot be ended again: it has no notes
		() => write_built(run, CFG, [], out),
		// @ts-expect-error -- there is no path to delete
		() => run.minted
	];
	expect(again).toBeTypeOf('function');
	delete process.env.__OGYGIA_IMAGE_BUILD;
	remove_dir(out);
});

test('an end handed a run with no notes path deletes no folder, not even the working one, and writes nothing', async () => {
	const open = await open_run();
	const out = output('<p>no image</p>');
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-cwd-'));
	const was = process.cwd();
	const before = process.env.__OGYGIA_IMAGE_BUILD;
	const deleted: unknown[] = [];
	process.chdir(cwd);
	const rm = vi.spyOn(fs, 'rmSync').mockImplementation((at) => void deleted.push(at));
	try {
		const names = new Map([['url', 'bytes']]);
		await write_built({ ...open, minted: '' }, CFG, [], out, undefined, undefined, names);
		expect(deleted).toEqual([]);
		expect(process.env.__OGYGIA_IMAGE_BUILD).toBe(before);
		expect(Object.fromEntries(names)).toEqual({ url: 'bytes' });
	} finally {
		rm.mockRestore();
		process.chdir(was);
		delete process.env.__OGYGIA_IMAGE_BUILD;
		remove_dir(path.dirname(open.minted));
		remove_dir(cwd);
		remove_dir(out);
	}
});

test('a build that takes over from one that never ended holds none of its notes or mark', async () => {
	const old = await open_run();
	const before = process.env.__OGYGIA_IMAGE_BUILD;
	drop_run({ ...old, minted: `${old.minted}.other` });
	expect(process.env.__OGYGIA_IMAGE_BUILD).toBe(before);
	drop_run(old);
	expect(build_handoff()).toEqual({
		kind: 'served',
		store: old.store,
		root: old.root,
		avif_effort: old.avif_effort,
		remote: old.remote
	});
	const out = output('');
	const next = await start_run(process.cwd(), out);
	expect(next.minted).not.toBe(old.minted);
	expect(next.mark).not.toBe(old.mark);
	await write_built(next, CFG, [], out);
	const env = process.env.__OGYGIA_IMAGE_BUILD;
	drop_run(next);
	expect(process.env.__OGYGIA_IMAGE_BUILD).toBe(env);
	remove_dir(path.dirname(old.minted));
});

const MARK = '//0123456789abcdef.ogygia.invalid';

test("a run's marked files are removed from the prerendered folder, its pages, data and escaped ones, and no other file", () => {
	const out = output(`<img src="${MARK}/_app/immutable/og/x.webp">`);
	const at = (...names: string[]): string => path.join(out, ...names);
	fs.mkdirSync(at('prerendered', 'data', 'a'), { recursive: true });
	fs.writeFileSync(at('prerendered', 'data', 'a', 'b.json'), encodeURIComponent(MARK));
	const other = '//fedcba9876543210.ogygia.invalid/x';
	fs.writeFileSync(at('prerendered', 'other.html'), other);
	fs.writeFileSync(at('client', 'marked.html'), MARK);
	remove_marked(out, MARK);
	expect(fs.existsSync(at('prerendered', 'pages', 'index.html'))).toBe(false);
	expect(fs.existsSync(at('prerendered', 'data', 'a', 'b.json'))).toBe(false);
	expect(fs.readFileSync(at('prerendered', 'other.html'), 'utf8')).toBe(other);
	expect(fs.readFileSync(at('client', 'marked.html'), 'utf8')).toBe(MARK);
	remove_marked(path.join(out, 'no-output'), MARK);
	remove_dir(out);
});

for (const mark of ['', '//', '//a', '//.ogygia.invalid', `${MARK}/x`, `x${MARK}`])
	test(`a mark no build makes (${JSON.stringify(mark)}) removes no file`, () => {
		const out = output(`<p>a ${MARK} .ogygia.invalid //</p>`);
		remove_marked(out, mark);
		expect(fs.existsSync(path.join(out, 'prerendered', 'pages', 'index.html'))).toBe(true);
		remove_dir(out);
	});

test("a late run is in no environment, has no mark and no folder, and is the held run's in all else", async () => {
	const held = await open_run();
	const env = process.env.__OGYGIA_IMAGE_BUILD;
	const late = late_run(held);
	expect(process.env.__OGYGIA_IMAGE_BUILD).toBe(env);
	expect(late).toEqual({ ...held, mark: '', minted: late.minted });
	expect(late.minted).not.toBe(held.minted);
	expect(path.dirname(path.dirname(late.minted))).toBe(path.dirname(path.dirname(held.minted)));
	expect(fs.existsSync(path.dirname(late.minted))).toBe(false);
	delete process.env.__OGYGIA_IMAGE_BUILD;
	remove_dir(path.dirname(held.minted));
});

test('an end that fails on a bad note deletes nothing beside it, and the next build starts a run of its own', async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	note_built(handoff.minted, 'not a recipe');
	const beside = path.join(path.dirname(handoff.minted), 'keep.txt');
	fs.writeFileSync(beside, 'kept');
	const out = output('<p></p>');
	await expect(write_built(handoff, CFG, [], out)).rejects.toMatchObject({
		code: 'image_unsettled'
	});
	expect(fs.readFileSync(beside, 'utf8')).toBe('kept');
	const next = await start_run(process.cwd(), out);
	expect(next.minted).not.toBe(handoff.minted);
	expect(next.mark).not.toBe(handoff.mark);
	remove_dir(path.dirname(handoff.minted));
});

test("an end removes its run's notes folder, and closes the run's head start: a file noted after it is not made", async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const out = output('<p>no images</p>');
	const handoff = await start_run(process.cwd(), out);
	await write_built(handoff, CFG, [], out);
	expect(fs.existsSync(path.dirname(handoff.minted))).toBe(false);
	const made = vi.spyOn(FileStore.prototype, 'find');
	const channel = new BroadcastChannel(built_channel(handoff.minted));
	channel.postMessage(`${id}-64x43/_app/immutable/assets/h.Ab12.jpg.webp`);
	await new Promise((resolve) => setTimeout(resolve, 100));
	channel.close();
	expect(made).not.toHaveBeenCalled();
	made.mockRestore();
});

test('an end that is not late leaves no late handoff, so a page rendered after it may name any file', async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	await write_built(await open_run(), CFG, [], output('<p></p>'));
	expect(ended()).not.toHaveProperty('late');
	expect(ended()).not.toHaveProperty('renamed');
});

for (const late of [false, true])
	test(`${late ? 'a late' : 'an'} ended run is kept by any config that resolves after (the prerender's own, a tool's), and the next server leg's is a run of its own`, async () => {
		delete process.env.__OGYGIA_IMAGE_BUILD;
		const out = output('<p></p>');
		await write_built(await open_run(), CFG, [], out, undefined, undefined, new Map(), late);
		const env = process.env.__OGYGIA_IMAGE_BUILD;
		expect((await handoff_for(true)).kind).toBe('ended');
		expect(process.env.__OGYGIA_IMAGE_BUILD).toBe(env);
		const elsewhere = await handoff_for(true, path.join(out, 'elsewhere'));
		expect(elsewhere.kind).toBe(late ? 'ended' : 'open');
		process.env.__OGYGIA_IMAGE_BUILD = env;
		const next = await start_run(process.cwd(), out);
		expect(next.mark).not.toBe('');
		expect(build_handoff()).toEqual(next);
		expect(await start_run(process.cwd(), out)).toEqual(next);
	});

test('a run whose end failed has ended: no mark stays in the environment, and the names of the files it made do', async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	const out = output(`<img src="${handoff.mark}/_app/immutable/og/x.webp">`);
	for (const name of ['made', 'gone']) {
		const url = `https://images.example.com/${name}.jpg`;
		const cover = remoteImage(url, { width: 2400, height: 1600 });
		const recipe: Recipe = { ...cover, width: 64, height: 43, format: 'webp', from: 'remote' };
		note_built(handoff.minted, recipe_path(recipe, recipe_tail(recipe, [''])));
	}
	const names = new Map<string, string>();
	const fetch = (url: string): Promise<string> =>
		url.includes('made') ? Promise.resolve(jpg) : Promise.reject(new Error('404'));
	await expect(write_built(handoff, CFG, [], out, fetch, undefined, names)).rejects.toMatchObject({
		code: 'image_unsettled'
	});
	expect([...names.values()]).toEqual([id]);
	expect(ended().renamed).toEqual(Object.fromEntries(names));
	expect(fs.existsSync(path.dirname(handoff.minted))).toBe(false);
});

test("a config resolved again, the dev server's too, keeps the run a build holds, at its own root; a server leg's start does too", async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const run = await open_run();
	expect(await handoff_for(true)).toEqual(run);
	expect(await handoff_for(false)).toEqual(run);
	const out = output('');
	for (const moved of [
		await handoff_for(true, out),
		build_handoff(),
		await start_run(run.root, out),
		build_handoff()
	])
		expect(moved).toMatchObject({ minted: run.minted, mark: run.mark });
	expect(await handoff_for(true, out)).toEqual({ ...run, root: out });
	expect(build_handoff()).toEqual({ ...run, root: out });
	expect(await start_run(run.root, out)).toEqual(run);
	expect(build_handoff()).toEqual(run);
	await write_built(run, CFG, [], out);
	delete process.env.__OGYGIA_IMAGE_BUILD;
	expect((await handoff_for(false)).kind).toBe('served');
	const kept = path.join(path.dirname(run.store), 'own');
	const own = { store: kept, minted: '', root: process.cwd(), avif_effort: 5, remote: kept };
	process.env.__OGYGIA_IMAGE_BUILD = JSON.stringify(own);
	expect(await handoff_for(false)).toMatchObject({ kind: 'served', store: kept, remote: kept });
	delete process.env.__OGYGIA_IMAGE_BUILD;
	remove_dir(out);
});

test('a card that shows no remote image keeps its name, so its build names nothing by another', async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const run = await open_run();
	const json = '{"t":1}';
	const at: Recipe = {
		id: card_id({ digest: random_digest(), width: 64, height: 32 }, json),
		src: '',
		width: 64,
		height: 32,
		format: 'png',
		from: 'card',
		card: `PlainCard0000000/${b64url_encode(json)}`
	};
	note_built(run.minted, recipe_path(at, recipe_tail(at, [''])));
	const draw = async (): Promise<Uint8Array> => new Uint8Array(fs.readFileSync(jpg));
	const names = new Map<string, string>();
	const out = output('');
	await write_built(run, CFG, [], out, undefined, draw, names);
	expect(names.size).toBe(0);
	remove_dir(out);
});

test('a run whose notes folder is gone is no run to keep: the next start makes its own', async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const run = await open_run();
	remove_dir(path.dirname(run.minted));
	const env = process.env.__OGYGIA_IMAGE_BUILD;
	const resolved = await handoff_for(true);
	expect(resolved).toMatchObject({ kind: 'open' });
	expect(resolved).not.toEqual(run);
	process.env.__OGYGIA_IMAGE_BUILD = env;
	expect((await start_run(process.cwd(), output(''))).minted).not.toBe(run.minted);
});

test('an ended handoff whose names are null has none', () => {
	process.env.__OGYGIA_IMAGE_BUILD = JSON.stringify({
		store: 's',
		minted: '',
		written: 'w',
		renamed: null
	});
	expect(ended()).not.toHaveProperty('renamed');
	delete process.env.__OGYGIA_IMAGE_BUILD;
});

test('a file that could not be written is named by nothing', async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	const out = output('');
	const cover = remoteImage('https://images.example.com/a.jpg', { width: 2400, height: 1600 });
	const recipe: Recipe = { ...cover, width: 64, height: 43, format: 'webp', from: 'remote' };
	note_built(handoff.minted, recipe_path(recipe, recipe_tail(recipe, [''])));
	fs.writeFileSync(path.join(out, 'client', '_app', 'immutable', 'og'), 'a file in its way');
	const names = new Map<string, string>();
	await expect(
		write_built(handoff, CFG, [], out, () => Promise.resolve(jpg), undefined, names)
	).rejects.toMatchObject({ code: 'image_unsettled' });
	expect(names.size).toBe(0);
});

test("a prerendered page's files are written under the app folder, and its marked URLs name them", async () => {
	const handoff = await open_run();
	note_built(handoff.minted, `${id}-64x43/_app/immutable/assets/h.Ab12.jpg.webp`);
	const marked = `${handoff.mark}/_app/immutable/og/${id}-64x43.webp`;
	const out = output(`<img src="${marked}" style="background:url(${marked})">`);
	await write_built(handoff, CFG, [], out);
	const file = path.join(out, 'client', '_app', 'immutable', 'og', `${id}-64x43.webp`);
	const meta = await sharp(fs.readFileSync(file)).metadata();
	expect([meta.format, meta.width, meta.height]).toEqual(['webp', 64, 43]);
	expect(fs.readFileSync(path.join(out, 'prerendered', 'pages', 'index.html'), 'utf8')).toBe(
		`<img src="/_app/immutable/og/${id}-64x43.webp" style="background:url(/_app/immutable/og/${id}-64x43.webp)">`
	);
});

test('the build hands what it renders after its end (an SPA fallback) the files it wrote, with no notes and no mark; the next build starts a new run', async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	const out = output('<p>no images</p>');
	await write_built(handoff, CFG, [], out);
	expect(ended().written).toBe(path.join(out, 'client', '_app'));
	const next = await start_run(process.cwd(), out);
	expect(next.minted).not.toBe(handoff.minted);
});

test("a warmed preset's files are written under the app folder by their recipe", async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	const out = output('<p>no images</p>');
	const desc = { id, width: 2400, height: 1600, format: 'jpeg' as const };
	await write_built(handoff, CFG, [{ file: jpg, desc, originals: {}, presets: ['thumb'] }], out);
	const made = fs.readdirSync(path.join(out, 'client', '_app', 'immutable', 'og')).sort();
	expect(made).toEqual([`${id}-100x100.webp`, `${id}-200x200.webp`]);
});

test("warming a preset warms its twins: a dark file's files are made from that file, and an art crop's from the source", async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	const out = output('<p>no images</p>');
	const dark = path.join(path.dirname(jpg), 'dark-twin.jpg');
	await sharp(jpg).negate().toFile(dark);
	const dark_id = await id_of(dark);
	const meta = await sharp(jpg).metadata();
	const shape = { width: meta.width, height: meta.height, format: 'jpeg' as const };
	const desc = {
		id,
		...shape,
		twins: [
			{
				media: '(prefers-color-scheme: dark)',
				theme: 'dark' as const,
				of: { id: dark_id, src: '', ...shape }
			}
		]
	};
	const cfg: RenderConfig = {
		...CFG,
		presets: {
			thumb: { ...CFG.presets.thumb, art: [{ media: '(max-width: 600px)', aspect: '2/1' }] }
		}
	};
	await write_built(
		handoff,
		cfg,
		[{ file: jpg, desc, originals: { [dark_id]: dark }, presets: ['thumb'] }],
		out
	);
	const made = fs.readdirSync(path.join(out, 'client', '_app', 'immutable', 'og')).sort();
	expect(made).toEqual(
		[
			`${id}-100x100.webp`,
			`${id}-200x200.webp`,
			`${id}-100x50.webp`,
			`${id}-200x100.webp`,
			`${dark_id}-100x100.webp`,
			`${dark_id}-200x200.webp`,
			`${dark_id}-100x50.webp`,
			`${dark_id}-200x100.webp`
		].sort()
	);
});

test('a page that changed a marked URL before writing it (escaped it) fails the build with a code', async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	note_built(handoff.minted, `${id}-64x43/_app/immutable/assets/h.Ab12.jpg.webp`);
	const marked = `${handoff.mark}/_app/immutable/og/${id}-64x43.webp`;
	const out = output(`<a href="/share?image=${encodeURIComponent(marked)}">share</a>`);
	await expect(write_built(handoff, CFG, [], out)).rejects.toMatchObject({
		code: 'image_mark_left'
	});
});

test('a file the build cannot make fails it with a code that names the source file, not only the made name', async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	const out = output('<p>no images</p>');
	const broken = path.join(out, 'client', '_app', 'immutable', 'assets', 'broken.Cd34.jpg');
	fs.writeFileSync(broken, 'not a jpeg');
	const broken_id = await id_of(broken);
	note_built(handoff.minted, `${broken_id}-64x43/_app/immutable/assets/broken.Cd34.jpg.webp`);
	await expect(write_built(handoff, CFG, [], out)).rejects.toMatchObject({
		code: 'image_unsettled',
		message: expect.stringContaining('_app/immutable/assets/broken.Cd34.jpg')
	});
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const warmed = await open_run();
	const desc = { id: broken_id, width: 2400, height: 1600, format: 'jpeg' as const };
	await expect(
		write_built(
			warmed,
			CFG,
			[{ file: broken, desc, originals: {}, presets: ['thumb'] }],
			output('')
		)
	).rejects.toMatchObject({ message: expect.stringContaining(broken) });
});

test('a build with many files it cannot make names every one, not only the first', async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const error = vi.spyOn(console, 'error').mockImplementation(() => {});
	const handoff = await open_run();
	const out = output('<p>no images</p>');
	for (const name of ['one.Aa11.jpg', 'two.Bb22.jpg']) {
		const broken = path.join(out, 'client', '_app', 'immutable', 'assets', name);
		fs.writeFileSync(broken, `not a jpeg ${name}`);
		note_built(handoff.minted, `${await id_of(broken)}-64x43/_app/immutable/assets/${name}.webp`);
	}
	const thrown = await write_built(handoff, CFG, [], out).catch((e: Error) => e.message);
	const said = [String(thrown), ...error.mock.calls.map((c) => String(c[0]))].join('\n');
	error.mockRestore();
	expect(said).toContain('one.Aa11.jpg');
	expect(said).toContain('two.Bb22.jpg');
});

/** A prerendered page holding `page(marked)`, `marked` the marked URL of a 64 × 43 file of the
 *  test's source, after the build's end, with `origin` noted as Kit's prerender origin. */
async function written(page: (marked: string) => string, origin?: string): Promise<string> {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	note_built(handoff.minted, `${id}-64x43/_app/immutable/assets/h.Ab12.jpg.webp`);
	if (origin !== undefined) note_origin(handoff.minted, origin);
	const out = output(page(`${handoff.mark}/_app/immutable/og/${id}-64x43.webp`));
	await write_built(handoff, CFG, [], out);
	return fs.readFileSync(path.join(out, 'prerendered', 'pages', 'index.html'), 'utf8');
}

test("a marked URL made absolute against the page's URL (an og:image, a feed's enclosure) names the file at Kit's prerender origin", async () => {
	const html = await written((marked) => {
		const share = new URL(marked, 'https://example.com/blog/a').href;
		const enclosure = new URL(marked, 'http://example.com/').href;
		return `<meta property="og:image" content="${share}"><enclosure url="${enclosure}"/>`;
	}, 'https://example.com');
	const file = `https://example.com/_app/immutable/og/${id}-64x43.webp`;
	expect(html).toBe(`<meta property="og:image" content="${file}"><enclosure url="${file}"/>`);
});

test("a marked URL made absolute while Kit's prerender origin is its default fails the build with a code that says to set it", async () => {
	for (const origin of [undefined, 'http://sveltekit-prerender'])
		await expect(
			written((marked) => `<meta content="${new URL(marked, 'https://example.com').href}">`, origin)
		).rejects.toMatchObject({
			code: 'image_mark_left',
			message: expect.stringMatching(/prerender\.origin/)
		});
});

test("a prerendered redirect to an image URL fails the build with a code, since Kit's redirect list the adapter reads keeps the mark", async () => {
	await expect(
		written(
			(marked) =>
				`<script>location.href=${JSON.stringify(marked)};</script><meta http-equiv="refresh" content="0;url=${marked}">`,
			'https://example.com'
		)
	).rejects.toMatchObject({
		code: 'image_mark_left',
		message: expect.stringMatching(/redirect/)
	});
});

test('a marked URL after a colon that starts no URL (a CSS custom property) is only unmarked', async () => {
	const html = await written(
		(marked) => `<div style="--src:${marked}"></div>`,
		'https://example.com'
	);
	expect(html).toBe(`<div style="--src:/_app/immutable/og/${id}-64x43.webp"></div>`);
});

test("a prerendered page's remoteImage() is fetched by the build, its files named by the bytes it got, and every name of them in the pages rewritten to that", async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	const url = 'https://images.example.com/hero.jpg';
	const cover = remoteImage(url, { width: 2400, height: 1600 });
	const recipe: Recipe = { ...cover, width: 64, height: 43, format: 'webp', from: 'remote' };
	note_built(handoff.minted, recipe_path(recipe, recipe_tail(recipe, [''])));
	const marked = `${handoff.mark}/_app/immutable/og/${cover.id}-64x43.webp`;
	const out = output(`<img src="${marked}"><script>{"id":"${cover.id}"}</script>`);
	const asked: string[] = [];
	await write_built(handoff, CFG, [], out, (at) => {
		asked.push(at);
		return Promise.resolve(jpg);
	});
	expect(asked).toEqual([url]);
	const made = fs.readdirSync(path.join(out, 'client', '_app', 'immutable', 'og'));
	expect(made).toEqual([`${id}-64x43.webp`]);
	expect(fs.readFileSync(path.join(out, 'prerendered', 'pages', 'index.html'), 'utf8')).toBe(
		`<img src="/_app/immutable/og/${id}-64x43.webp"><script>{"id":"${cover.id}"}</script>`
	);
});

test("a prerendered page's remoteImage() in a build with no image({ remote }) fails it, naming the host to list", async () => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
	const handoff = await open_run();
	const cover = remoteImage('https://images.example.com/hero.jpg', { width: 2400, height: 1600 });
	const recipe: Recipe = { ...cover, width: 64, height: 43, format: 'webp', from: 'remote' };
	note_built(handoff.minted, recipe_path(recipe, recipe_tail(recipe, [''])));
	await expect(write_built(handoff, CFG, [], output('<p></p>'))).rejects.toMatchObject({
		code: 'image_unsettled',
		message: expect.stringMatching(
			/https:\/\/images\.example\.com\/hero\.jpg[\s\S]*images\.example\.com/
		)
	});
});

describe('a prerendered card that shows a remote image', () => {
	const url = 'https://images.example.com/mark.png';
	const json = '{"t":1}';
	const card_tail = `RemoteCard000000/${b64url_encode(json)}`;
	const at = { file: '' };
	const solid = async (background: string): Promise<string> => {
		const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'og-image-mark-')), 'm.png');
		await sharp({ create: { width: 64, height: 32, channels: 3, background } })
			.png()
			.toFile(file);
		return file;
	};

	async function build(
		card_id_now: string,
		fetch_remote: (url: string, where?: string) => Promise<string> = () => Promise.resolve(at.file)
	): Promise<{ name: string; color: number[]; shown: string }> {
		delete process.env.__OGYGIA_IMAGE_BUILD;
		const handoff = await open_run();
		const recipe: Recipe = {
			id: card_id_now,
			src: '',
			width: 64,
			height: 32,
			format: 'png',
			from: 'card',
			card: card_tail
		};
		const shown = new FileStore(handoff.store).file(`${recipe_file(recipe)}.shown`);
		note_built(handoff.minted, recipe_path(recipe, recipe_tail(recipe, [''])));
		const out = output(`<img src="${handoff.mark}/_app/immutable/og/${card_id_now}-64x32.png">`);
		await write_built(
			handoff,
			CFG,
			[],
			out,
			fetch_remote,
			async (_tail: string, _id: string, remote?: (url: URL) => Promise<Uint8Array>) =>
				remote ? remote(new URL(url)) : new Uint8Array(fs.readFileSync(at.file))
		);
		const page = fs.readFileSync(path.join(out, 'prerendered', 'pages', 'index.html'), 'utf8');
		const name = /\/_app\/immutable\/og\/(c[\w-]+)-64x32\.png/.exec(page)![1]!;
		const file = path.join(out, 'client', '_app', 'immutable', 'og', `${name}-64x32.png`);
		const { data } = await sharp(fs.readFileSync(file)).raw().toBuffer({ resolveWithObject: true });
		return { name, color: [...data.subarray(0, 3)], shown };
	}

	test("is named by the bytes it drew: when the host's image changes, the next (warm) build writes a new file, never the old picture under the old name", async () => {
		const id = card_id({ digest: random_digest(), width: 64, height: 32 }, json);
		at.file = await solid('#ff0000');
		const first = await build(id);
		expect(first.color).toEqual([255, 0, 0]);
		at.file = await solid('#0000ff');
		const second = await build(id);
		expect(second.color).toEqual([0, 0, 255]);
		expect(second.name).not.toBe(first.name);
		at.file = await solid('#0000ff');
		expect((await build(id)).name, 'the same bytes name the same file').toBe(second.name);
	});

	test("fetches its remote image as a share card, so the build's remote messages name a card as the asker", async () => {
		const id = card_id({ digest: random_digest(), width: 64, height: 32 }, json);
		at.file = await solid('#00ff00');
		const asked: (string | undefined)[] = [];
		await build(id, (_url, where) => {
			asked.push(where);
			return Promise.resolve(at.file);
		});
		expect(asked).toEqual(['a share card']);
	});

	test('a record of the URLs it showed that is torn, or not a list of http(s) URLs, is a miss: the card is drawn again, never a failed build', async () => {
		const id = card_id({ digest: random_digest(), width: 64, height: 32 }, json);
		at.file = await solid('#ff00ff');
		const first = await build(id);
		for (const record of ['["https://images.ex', '{}', '[1]', '["file:///etc/passwd"]']) {
			fs.writeFileSync(first.shown, record);
			const fetched: string[] = [];
			const again = await build(id, (url) => {
				fetched.push(url);
				return Promise.resolve(at.file);
			});
			expect([again.name, again.color], record).toEqual([first.name, [255, 0, 255]]);
			expect(fetched, record).toEqual([url]);
			expect(JSON.parse(fs.readFileSync(first.shown, 'utf8')), record).toEqual([url]);
		}
	});
});
