// The macro's `ops`: a turn that is no quarter grows the picture, and a value sharp refuses fails the
// build where the image is planned, naming the operation.
import fs from 'node:fs';
import sharp from 'sharp';
import { beforeAll, describe, expect, test } from 'vitest';
import type { ImageOps } from '../src/descriptor.ts';
import { plan_image, settle } from '../src/vite/plan.ts';
import { make_images } from './fixtures.ts';

let img: Awaited<ReturnType<typeof make_images>>;
beforeAll(async () => {
	img = await make_images();
});

const planned = (ops: ImageOps, placeholder = true) =>
	plan_image(img.small, settle({}, { ops, placeholder }));

describe('a turn', () => {
	test('of any angle is planned at the size sharp makes it', async () => {
		const bytes = await sharp(img.jpg).resize(300, 200).jpeg().toBuffer();
		const file = `${img.dir}/turned.jpg`;
		fs.writeFileSync(file, bytes);
		for (const rotate of [45, -45, 10, 30, 100.5, 90, 180, 270, 360, -90]) {
			const turned = await sharp(await sharp(bytes).rotate(rotate).toBuffer()).metadata();
			const plan = await plan_image(file, settle({}, { ops: { rotate }, placeholder: false }));
			expect([plan.width, plan.height], String(rotate)).toEqual([turned.width, turned.height]);
		}
	});

	test('of a photo stored sideways turns its shown size', async () => {
		const plan = await plan_image(img.rotated, settle({}, { ops: { rotate: 45 } }));
		expect([plan.width, plan.height]).toEqual([354, 354]);
	});
});

describe('a value sharp refuses', () => {
	const BAD: readonly [string, ImageOps][] = [
		['rotate', { rotate: '45' as never }],
		['blur', { blur: -1 }],
		['blur', { blur: 5000 }],
		['gamma', { gamma: 9 }],
		['tint', { tint: 'not a colour' }],
		['modulate.brightness', { modulate: { brightness: -1 } }],
		['modulate.saturation', { modulate: { brightness: 1, saturation: 'x' as never } }],
		['modulate.hue', { modulate: { hue: 'x' as never } }],
		['modulate.lightness', { modulate: { lightness: 'x' as never } }],
		['modulate', { modulate: 3 as never }]
	];

	test('fails the build naming the file, the operation and what it must be, with a placeholder or without', async () => {
		for (const [key, ops] of BAD)
			for (const placeholder of [true, false]) {
				const error = await planned(ops, placeholder).then(
					() => null,
					(e: Error) => e
				);
				expect(error?.message, `${key} ${JSON.stringify(ops)}`).toMatch(/image_option_invalid/);
				expect(error!.message).toContain(`icon.png: image option 'ops.${key}' must be `);
			}
	});

	test('a value sharp takes still plans', async () => {
		const GOOD: readonly ImageOps[] = [
			{ rotate: 12.5 },
			{ blur: 0 },
			{ blur: 0.3 },
			{ gamma: 2.2 },
			{ tint: 'rebeccapurple' },
			{ tint: '#123456' },
			{ modulate: {} },
			{ modulate: { brightness: 1.1, saturation: 0, hue: 90, lightness: -5 } },
			{ flip: true, flop: true, grayscale: true, sharpen: true, normalize: true, negate: true }
		];
		for (const ops of GOOD) expect((await planned(ops)).format, JSON.stringify(ops)).toBe('png');
	});
});
