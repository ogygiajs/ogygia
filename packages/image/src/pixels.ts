/**
 * The pixels: sharp, for the two moments that touch them. At compile a source is measured and its
 * placeholder made (./vite/plan.ts); at settle one recipe is encoded (./settle.ts). Both read the
 * source the same way: EXIF orientation applied, then the source's operations, then the box.
 *
 * @packageDocumentation
 */
import sharp, { type Metadata, type Sharp } from 'sharp';
import { DEFAULT_AVIF_EFFORT, DEFAULT_QUALITY } from './config.ts';
import type { ImageFormat, ImageOps } from './descriptor.ts';
import { source_failure, SourceUnreadable } from './maker.ts';
import { FRAME_PIXELS_MAX, REMOTE_TAIL } from './recipe.ts';

/** The libvips version the files are made with: part of every cache key. */
export const VIPS_VERSION: string = sharp.versions.vips;

const FRAMED: ReadonlySet<string> = new Set(['gif', 'webp']);

/** Whether a source with `meta` moves: a GIF or a WebP of more than one frame. The pages of a TIFF
 *  or an AVIF are pictures of their own, not frames: its first is the image. */
export function moves(meta: Metadata): boolean {
	return FRAMED.has(meta.format) && (meta.pages ?? 1) > 1;
}

/** A source's shown size: one frame's stored size turned by its EXIF orientation and its
 *  operations (a turn that is no quarter grows the picture to hold its corners, as sharp does). */
export function shown_size(meta: Metadata, ops: ImageOps): { width: number; height: number } {
	let w = meta.width;
	let h = meta.pageHeight ?? meta.height;
	// @why EXIF orientations 5–8 store the picture turned a quarter, so its stored width is its shown height (test: packages/image/test/plan.test.ts › EXIF orientation is applied: a portrait stored sideways reports its shown size)
	if ((meta.orientation ?? 1) >= 5) [w, h] = [h, w];
	return ops.rotate ? turned(w, h, ops.rotate) : { width: w, height: h };
}

function turned(w: number, h: number, degrees: number): { width: number; height: number } {
	const angle = (degrees * Math.PI) / 180;
	const cos = Math.abs(Math.cos(angle));
	const sin = Math.abs(Math.sin(angle));
	return { width: Math.round(w * cos + h * sin), height: Math.round(w * sin + h * cos) };
}

/** The source's metadata, every frame counted; the first page's alone for a file whose pages are of
 *  different sizes (a scan and its thumbnail), which libvips does not read together. Its header
 *  only: no pixel is read, so no limit applies (see {@link too_large}). */
export async function metadata_of(bytes: Uint8Array): Promise<Metadata> {
	try {
		return await sharp(bytes, { animated: true, limitInputPixels: false }).metadata();
	} catch (e) {
		const first = await sharp(bytes, { limitInputPixels: false }).metadata();
		if (moves(first)) throw e;
		return first;
	}
}

export { FRAME_PIXELS_MAX };

/** The most pixels an animation's frames may add up to. sharp reads the frames one after another,
 *  so memory stays small; the time an encode takes grows with them (a 1200 × 800 recording of 300
 *  frames, 288 million pixels, takes about half a second). */
export const ANIMATION_PIXELS_MAX: number = 2 ** 32;

/** The pixels an encode of a source with `meta` reads: one frame, or every frame of an
 *  animation. */
export function pixels_read(meta: Metadata): number {
	return meta.width * meta.height;
}

/** Why a source with `meta` is too large to encode, or null. */
export function too_large(meta: Metadata): string | null {
	const pages = meta.pages ?? 1;
	const frame = meta.width * (pages > 1 && meta.pageHeight ? meta.pageHeight : meta.height);
	if (frame > FRAME_PIXELS_MAX)
		return `${meta.width} × ${frame / meta.width} pixels a frame, past the ${FRAME_PIXELS_MAX} one frame may have`;
	if (moves(meta) && frame * pages > ANIMATION_PIXELS_MAX)
		return `${pages} frames of ${meta.width} × ${frame / meta.width} pixels, ${frame * pages} in all, past the ${ANIMATION_PIXELS_MAX} an animation may have`;
	return null;
}

/** The source → `width` × `height`, cut to that box around `position`. `pixels` is the most it
 *  reads: one frame, or every frame of an animation ({@link pixels_read}). */
export function pipeline(
	bytes: Uint8Array,
	ops: ImageOps,
	animated: boolean,
	width: number,
	height: number,
	position?: string,
	pixels: number = FRAME_PIXELS_MAX
): Sharp {
	const img = with_ops(sharp(bytes, { animated, limitInputPixels: pixels }).autoOrient(), ops);
	return img.resize({ width, height, fit: 'cover', position: position_of(position) });
}

function with_ops(img: Sharp, ops: ImageOps): Sharp {
	if (ops.rotate) img = img.rotate(ops.rotate);
	if (ops.flip) img = img.flip();
	if (ops.flop) img = img.flop();
	if (ops.grayscale) img = img.grayscale();
	if (ops.blur) img = img.blur(ops.blur);
	if (ops.sharpen) img = img.sharpen();
	if (ops.normalize) img = img.normalize();
	if (ops.negate) img = img.negate();
	if (ops.gamma) img = img.gamma(ops.gamma);
	if (ops.tint) img = img.tint(ops.tint);
	if (ops.modulate) img = img.modulate(ops.modulate);
	return img;
}

const OP_RULES: Readonly<Record<string, string>> = {
	rotate: 'a number of degrees',
	blur: 'a number from 0.3 to 1000',
	gamma: 'a number from 1 to 3',
	tint: "a CSS color, like '#3366ff'",
	modulate: 'an object of numbers, { brightness, saturation, hue, lightness }',
	'modulate.brightness': 'a number, 0 or more',
	'modulate.saturation': 'a number, 0 or more',
	'modulate.hue': 'a number of degrees',
	'modulate.lightness': 'a number'
};

function takes(ops: ImageOps): boolean {
	try {
		with_ops(sharp({ create: { width: 1, height: 1, channels: 3, background: '#000000' } }), ops);
		return true;
		// oxlint-disable-next-line ogygia/no-silent-failures -- sharp throws at once on a value it cannot use: that is the answer
	} catch {
		return false;
	}
}

/** The first operation of `ops` whose value sharp refuses, by its path (`modulate.hue`), and what it
 *  must be; or null when sharp takes them all. sharp checks a value when it is handed it, before
 *  any pixel is read, so nothing is decoded. */
export function refused_op(ops: ImageOps): { key: string; rule: string } | null {
	const each: [string, ImageOps][] = Object.entries(ops.modulate ?? {}).map(([k, v]) => [
		`modulate.${k}`,
		{ modulate: { [k]: v } }
	]);
	for (const [k, v] of Object.entries(ops)) each.push([k, { [k]: v }]);
	const key = each.find(([, one]) => !takes(one))?.[0];
	return key === undefined ? null : { key, rule: OP_RULES[key] ?? 'a value sharp takes' };
}

function position_of(position: string | undefined): string | number {
	if (position === 'attention' || position === 'entropy') return sharp.strategy[position];
	if (position === undefined || position === 'center') return 'centre';
	return position;
}

/** One file's bytes: the source at `width` × `height` in `format`. */
export async function encode(
	bytes: Uint8Array,
	file: {
		width: number;
		height: number;
		format: ImageFormat;
		quality?: number;
		position?: string;
		ops?: ImageOps;
	},
	animated: boolean,
	pixels: number = FRAME_PIXELS_MAX,
	avif_effort: number = DEFAULT_AVIF_EFFORT
): Promise<Buffer> {
	let img = pipeline(
		bytes,
		file.ops ?? {},
		animated,
		file.width,
		file.height,
		file.position,
		pixels
	);
	const q = file.quality;
	if (file.format === 'avif')
		img = img.avif({
			quality: q ?? DEFAULT_QUALITY.avif,
			effort: avif_effort,
			chromaSubsampling: '4:2:0'
		});
	else if (file.format === 'webp')
		img = img.webp({
			quality: q ?? DEFAULT_QUALITY.webp,
			effort: 4,
			...(animated ? { loop: 0 } : {})
		});
	else if (file.format === 'jpeg')
		img = img.jpeg({ quality: q ?? DEFAULT_QUALITY.jpeg, mozjpeg: true });
	else img = img.png({ compressionLevel: 9, ...(q !== undefined ? { quality: q } : {}) });
	return img.toBuffer();
}

const PLACEHOLDER_WIDTH = 16;

/** The placeholder of a source of shown `size`: a 16 px WebP data URL, or undefined for a source
 *  that is not opaque (a blur would show through it). */
export async function placeholder_of(
	bytes: Uint8Array,
	ops: ImageOps,
	size: { width: number; height: number }
): Promise<string | undefined> {
	const w = Math.min(PLACEHOLDER_WIDTH, size.width);
	const h = Math.max(1, Math.round((w * size.height) / size.width));
	const { data } = await pipeline(bytes, ops, false, w, h)
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });
	for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return undefined;
	const tiny = await pipeline(bytes, ops, false, w, h)
		.removeAlpha()
		.webp({ quality: 50, effort: 6 })
		.toBuffer();
	return `data:image/webp;base64,${tiny.toString('base64')}`;
}

/** One recipe's file from its original's bytes, AVIF at `avif_effort`. Every frame is kept when the
 *  original moves and the format holds frames; a `still`, and an AVIF, PNG or JPEG, is the first
 *  alone. An original {@link too_large} to read, or whose header or pixels do not decode, fails as
 *  `SourceUnreadable`, saying why; any other failure (memory) is thrown as it is. */
export async function encode_recipe(
	bytes: Uint8Array,
	recipe: {
		width: number;
		height: number;
		format: ImageFormat;
		quality?: number;
		position?: string;
		still?: true;
		ops?: ImageOps;
		tail?: string;
	},
	avif_effort: number = DEFAULT_AVIF_EFFORT
): Promise<Buffer> {
	const meta = await metadata_of(bytes).catch((e: unknown) => {
		throw source_failure(e);
	});
	const why = too_large(meta);
	if (why !== null) throw new SourceUnreadable(`the original is too large to read: ${why}`);
	const animated = !recipe.still && moves(meta) && FRAMED.has(recipe.format);
	const box = recipe.tail?.startsWith(REMOTE_TAIL)
		? within(recipe, shown_size(meta, recipe.ops ?? {}))
		: recipe;
	return encode(bytes, box, animated, pixels_read(meta), avif_effort).catch((e: unknown) => {
		throw source_failure(e);
	});
}

function within<T extends { width: number; height: number }>(
	box: T,
	source: { width: number; height: number }
): T {
	const scale = Math.min(1, source.width / box.width, source.height / box.height);
	if (scale === 1) return box;
	return {
		...box,
		width: Math.max(1, Math.floor(box.width * scale)),
		height: Math.max(1, Math.floor(box.height * scale))
	};
}
