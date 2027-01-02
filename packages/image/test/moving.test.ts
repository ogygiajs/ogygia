// What moves: an animated GIF or WebP, local or behind a `remoteImage()` URL. A TIFF's pages are not
// an animation's frames, and a format with no frames (AVIF, PNG, JPEG) holds the first frame, never
// every frame stacked in one tall picture.
import fs from 'node:fs';
import sharp from 'sharp';
import { beforeAll, describe, expect, test } from 'vitest';
import { DEFAULT_BREAKPOINTS, type RenderConfig } from '../src/config.ts';
import { fit_to_card } from '../src/cards/fit.ts';
import { lay_out, STILL_MEDIA } from '../src/layout.ts';
import { encode_recipe } from '../src/pixels.ts';
import { recipe_tail, type Recipe } from '../src/recipe.ts';
import { remoteImage } from '../src/remote-image.ts';
import { plan_image, settle } from '../src/vite/plan.ts';
import { make_images } from './fixtures.ts';

const CFG: RenderConfig = {
	formats: ['avif', 'webp'],
	breakpoints: DEFAULT_BREAKPOINTS,
	presets: {},
	paths: { base: '', assets: '', app_dir: '_app' },
	warmed: false
};
const COLORS = ['#ff0000', '#00ff00', '#0000ff'];

let dir: string;
let gif: Buffer;
let moving_webp: Buffer;
let tiff: Buffer;
beforeAll(async () => {
	const img = await make_images();
	dir = img.dir;
	gif = fs.readFileSync(img.gif);
	moving_webp = await sharp(gif, { animated: true }).webp().toBuffer();
	const pages = await Promise.all(
		COLORS.map((background) =>
			sharp({ create: { width: 64, height: 48, channels: 3, background } })
				.png()
				.toBuffer()
		)
	);
	tiff = await sharp(pages, { join: { animated: true } })
		.tiff()
		.toBuffer();
});

/** An uncompressed RGB TIFF with one page of one colour per `[width, height, rgb]`: pages of different
 *  sizes (a scan and its thumbnail), which sharp does not write. */
function paged_tiff(pages: readonly (readonly [number, number, readonly number[]])[]): Buffer {
	const parts: Buffer[] = [Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0])];
	let at = 8;
	pages.forEach(([width, height, rgb], i) => {
		const ENTRIES = 10;
		const bits_at = at + 2 + ENTRIES * 12 + 4;
		const pixels_at = bits_at + 6;
		const pixels = Buffer.alloc(width * height * 3, Buffer.from(rgb));
		const end = pixels_at + pixels.length + (pixels.length % 2);
		const ifd = Buffer.alloc(pixels_at - at);
		ifd.writeUInt16LE(ENTRIES, 0);
		const tags: [number, number, number, number][] = [
			[256, 4, 1, width],
			[257, 4, 1, height],
			[258, 3, 3, bits_at],
			[259, 3, 1, 1],
			[262, 3, 1, 2],
			[273, 4, 1, pixels_at],
			[277, 3, 1, 3],
			[278, 4, 1, height],
			[279, 4, 1, pixels.length],
			[284, 3, 1, 1]
		];
		tags.forEach(([tag, type, count, value], t) => {
			ifd.writeUInt16LE(tag, 2 + t * 12);
			ifd.writeUInt16LE(type, 4 + t * 12);
			ifd.writeUInt32LE(count, 6 + t * 12);
			ifd.writeUInt32LE(value, 10 + t * 12);
		});
		ifd.writeUInt32LE(i === pages.length - 1 ? 0 : end, 2 + ENTRIES * 12);
		for (let b = 0; b < 3; b++) ifd.writeUInt16LE(8, bits_at - at + b * 2);
		parts.push(ifd, pixels, Buffer.alloc(pixels.length % 2));
		at = end;
	});
	return Buffer.concat(parts);
}

async function made(bytes: Uint8Array, recipe: Omit<Recipe, 'src' | 'id'>) {
	const tail = recipe_tail({ id: 'r', src: 'https://images.example.com/a', ...recipe }, []);
	const file = await encode_recipe(bytes, { ...recipe, tail });
	const { width, height, pages, pageHeight } = await sharp(file, { animated: true }).metadata();
	return { file, width, height: pageHeight ?? height, frames: pages ?? 1 };
}

/** The colour in the middle of a file's first frame, each channel to 0 or 1. */
async function middle(file: Uint8Array): Promise<number[]> {
	const { data, info } = await sharp(file)
		.removeAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });
	const at = (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 3;
	return [...data.subarray(at, at + 3)].map((c) => Math.round(c / 255));
}

describe('a moving image from remoteImage()', () => {
	test('a .gif URL is asked for as WebP only, which keeps its frames, with a still for reduced motion', () => {
		const of = remoteImage('https://images.example.com/spin.gif', { width: 320, height: 240 });
		const asked: Recipe[] = [];
		const laid = lay_out(of, { width: 160 }, CFG, (r) => {
			asked.push(r);
			return `/${r.width}${r.still ? '-s' : ''}.${r.format}`;
		});
		expect([...new Set(asked.filter((r) => !r.still).map((r) => r.format))]).toEqual(['webp']);
		expect(laid.sources.filter((s) => s.media === STILL_MEDIA).map((s) => s.type)).toEqual([
			'image/avif',
			'image/webp'
		]);
	});

	test('its bytes as AVIF, PNG or JPEG are the first frame at the asked box, not every frame stacked', async () => {
		for (const bytes of [gif, moving_webp])
			for (const format of ['avif', 'png', 'jpeg'] as const) {
				const out = await made(bytes, { width: 160, height: 120, format, from: 'remote' });
				expect([out.width, out.height, out.frames], format).toEqual([160, 120, 1]);
				expect(await middle(out.file), format).toEqual([1, 0, 0]);
			}
	});

	test('its bytes as WebP keep every frame', async () => {
		for (const bytes of [gif, moving_webp]) {
			const out = await made(bytes, { width: 160, height: 120, format: 'webp', from: 'remote' });
			expect([out.width, out.height, out.frames]).toEqual([160, 120, 3]);
		}
	});

	test('a still asked for larger than the source is capped at one frame, not at every frame stacked', async () => {
		const box = { width: 320, height: 480 };
		const out = await made(gif, { ...box, format: 'webp', still: true, from: 'remote' });
		expect([out.width, out.height, out.frames]).toEqual([160, 240, 1]);
	});
});

describe('a TIFF of many pages', () => {
	test('is planned as a still picture of its first page', async () => {
		const file = `${dir}/pages.tiff`;
		fs.writeFileSync(file, tiff);
		const plan = await plan_image(file, settle({}, {}));
		expect([plan.format, plan.animated, plan.width, plan.height]).toEqual(['tiff', false, 64, 48]);
	});

	test('whose pages differ in size (a scan and its thumbnail) is its first page too', async () => {
		const scan = paged_tiff([
			[60, 40, [255, 0, 0]],
			[20, 14, [0, 0, 255]]
		]);
		const file = `${dir}/scan.tiff`;
		fs.writeFileSync(file, scan);
		const plan = await plan_image(file, settle({}, {}));
		expect([plan.format, plan.animated, plan.width, plan.height]).toEqual(['tiff', false, 60, 40]);
		const out = await made(scan, { width: 30, height: 20, format: 'png' });
		expect([out.width, out.height, ...(await middle(out.file))]).toEqual([30, 20, 1, 0, 0]);
	});

	test('makes each file from its first page', async () => {
		for (const format of ['avif', 'webp', 'png'] as const) {
			const out = await made(tiff, { width: 32, height: 24, format });
			expect([out.width, out.height, out.frames], format).toEqual([32, 24, 1]);
			expect(await middle(out.file), format).toEqual([1, 0, 0]);
		}
	});

	test('is fitted to a card by its first page', async () => {
		const fitted = await fit_to_card(tiff, 32, 24);
		const meta = await sharp(fitted.bytes).metadata();
		expect(meta.width / meta.height).toBeCloseTo(64 / 48, 1);
	});
});
