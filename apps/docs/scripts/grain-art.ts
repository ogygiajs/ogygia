/**
 * Bakes the site's paper grain to two tileable WebP files in src/lib/sea/ (committed: the site build
 * never runs this): a fine speckle, a few soft smudges and some short hairline scratches, drawn
 * from a seeded random source so a rerun gives the same files. Each pixel is ink with a little
 * alpha, so the tile sits over any page colour. Re-run after changing the drawing:
 *
 *   pnpm --filter docs grain-art
 */
import { mkdir } from 'node:fs/promises';
import sharp from 'sharp';

const SIZE = 320;
const out_dir = new URL('../src/lib/sea/', import.meta.url);

function rng(seed: number) {
	return () => {
		seed |= 0;
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** One alpha layer (0..1 per pixel); every mark wraps at the edges so the tile repeats seamlessly. */
function draw(seed: number): Float32Array {
	const r = rng(seed);
	const a = new Float32Array(SIZE * SIZE);
	const put = (x: number, y: number, v: number) => {
		const i = (((y % SIZE) + SIZE) % SIZE) * SIZE + (((x % SIZE) + SIZE) % SIZE);
		a[i] = Math.min(1, a[i] + v);
	};
	// fine grain: most pixels get a whisper, a few get a speck
	for (let i = 0; i < a.length; i++) {
		const n = r();
		a[i] = n < 0.012 ? 0.35 + r() * 0.3 : n * 0.06;
	}
	// smudges: wide, faint blots
	for (let s = 0; s < 7; s++) {
		const cx = r() * SIZE;
		const cy = r() * SIZE;
		const rad = 30 + r() * 80;
		const k = 0.05 + r() * 0.05;
		for (let dy = -rad; dy <= rad; dy++)
			for (let dx = -rad; dx <= rad; dx++) {
				const d = Math.hypot(dx, dy) / rad;
				if (d < 1)
					put(Math.round(cx + dx), Math.round(cy + dy), k * (1 - d) * (1 - d) * (0.6 + r() * 0.4));
			}
	}
	// scratches: short hairlines at shallow angles
	for (let s = 0; s < 18; s++) {
		const x0 = r() * SIZE;
		const y0 = r() * SIZE;
		const len = 20 + r() * 110;
		const ang = (r() - 0.5) * 0.7 + (r() < 0.5 ? 0 : Math.PI / 2);
		const k = 0.08 + r() * 0.14;
		for (let t = 0; t < len; t++) {
			const fade = Math.sin((t / len) * Math.PI);
			put(Math.round(x0 + Math.cos(ang) * t), Math.round(y0 + Math.sin(ang) * t), k * fade);
		}
	}
	return a;
}

async function bake(name: string, ink: [number, number, number], seed: number, strength: number) {
	const a = draw(seed);
	const px = Buffer.alloc(SIZE * SIZE * 4);
	for (let i = 0; i < a.length; i++) {
		px[i * 4] = ink[0];
		px[i * 4 + 1] = ink[1];
		px[i * 4 + 2] = ink[2];
		px[i * 4 + 3] = Math.round(Math.min(1, a[i] * strength) * 255);
	}
	await sharp(px, { raw: { width: SIZE, height: SIZE, channels: 4 } })
		.webp({ quality: 70, alphaQuality: 60 })
		.toFile(new URL(name, out_dir).pathname);
}

await mkdir(out_dir, { recursive: true });
await bake('grain-light.webp', [24, 30, 26], 7, 0.36);
await bake('grain-dark.webp', [232, 240, 234], 11, 0.22);
console.log('grain-light.webp, grain-dark.webp');
