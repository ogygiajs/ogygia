// How a source is measured (its shown size, whether it moves) is part of each plan's key
// (MEASURE_VERSION): a change with no bump would leave a warm build cache on the old answer.
import fs from 'node:fs';
import sharp from 'sharp';
import { expect, test } from 'vitest';
import { MEASURE_VERSION, plan_image, settle } from '../src/vite/plan.ts';
import { make_images } from './fixtures.ts';

const SEEN: Readonly<Record<number, string>> = {
	2: 'photo 2400x1600, sideways 200x300, turned 90 200x300, turned 30 360x323, gif 320x240 moves, tiff 30x20'
};

test('a change to how a source is measured bumps MEASURE_VERSION, so no kept plan keeps the old answer', async () => {
	const img = await make_images();
	const small = `${img.dir}/small.jpg`;
	await sharp(img.jpg).resize(300, 200).jpeg().toFile(small);
	const page = (background: string) =>
		sharp({ create: { width: 30, height: 20, channels: 3, background } })
			.png()
			.toBuffer();
	const tiff = `${img.dir}/pages.tiff`;
	fs.writeFileSync(
		tiff,
		await sharp([await page('red'), await page('blue')], { join: { animated: true } })
			.tiff()
			.toBuffer()
	);
	const seen: string[] = [];
	for (const [name, file, ops] of [
		['photo', img.jpg, {}],
		['sideways', img.rotated, {}],
		['turned 90', small, { rotate: 90 }],
		['turned 30', small, { rotate: 30 }],
		['gif', img.gif, {}],
		['tiff', tiff, {}]
	] as const) {
		const plan = await plan_image(file, settle({}, { ops }));
		seen.push(`${name} ${plan.width}x${plan.height}${plan.animated ? ' moves' : ''}`);
	}
	expect(seen.join(', ')).toBe(SEEN[MEASURE_VERSION]);
});
