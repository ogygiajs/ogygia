import sharp from 'sharp';
import { expect, test } from 'vitest';
import { encode_recipe } from '../src/pixels.ts';

/** The AV1 sequence header fields of an AVIF file's av1C box (AV1-ISOBMFF §2.3.3). */
function av1c(file: Buffer): { profile: number; x: number; y: number; mono: number } {
	const at = file.indexOf('av1C');
	expect(at).toBeGreaterThan(0);
	const marker = file[at + 4]!;
	expect(marker).toBe(0x81);
	const a = file[at + 5]!;
	const b = file[at + 6]!;
	return { profile: a >> 5, mono: (b >> 4) & 1, x: (b >> 3) & 1, y: (b >> 2) & 1 };
}

test('an AVIF file is AV1 Main profile, chroma 4:2:0, which every AVIF decoder (iPhone Safari among them) takes', async () => {
	const width = 64;
	const height = 48;
	const raw = Buffer.alloc(width * height * 3);
	for (let i = 0; i < raw.length; i++) raw[i] = (i * 37) % 256;
	const photo = await sharp(raw, { raw: { width, height, channels: 3 } })
		.jpeg()
		.toBuffer();
	const file = await encode_recipe(new Uint8Array(photo), {
		width: 32,
		height: 24,
		format: 'avif'
	});
	expect(av1c(file)).toEqual({ profile: 0, mono: 0, x: 1, y: 1 });
});
