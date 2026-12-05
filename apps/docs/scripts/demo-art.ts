/**
 * Bakes the photos the image docs' live demos show, into src/lib/demos/images/ (committed: the site
 * build never runs this). Each is a full-bleed, opaque scene made from the site's own sea art (the
 * homepage's island with its ocean and its palm, under a sky, with the paper grain), so
 * `@ogygia/image` gives it a blur placeholder, and a light and a dark one of the same size, so they
 * pair as a dark twin. Re-run after changing the sea art:
 *
 *   pnpm --filter docs demo-art
 */
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const sea = new URL('../src/lib/sea/', import.meta.url);
const out_dir = new URL('../src/lib/demos/images/', import.meta.url);
const sea_file = (name: string) => fileURLToPath(new URL(name, sea));

/** The island art's own frame (island-*-2880.webp), and the part of it the scene keeps. */
const FRAME_W = 2880;
const FRAME_H = 840;
const WIDTH = 2400;
const HEIGHT = 1350;

const LOOKS = {
	light: { top: '#dfeae4', bottom: '#f3f4ef', sun: '#fff6d8' },
	dark: { top: '#070a09', bottom: '#13201a', sun: '#2a4739' }
} as const;

type Frond = { left: number; top: number; width: number; height: number };
const palm = JSON.parse(await readFile(sea_file('palm.json'), 'utf8')) as {
	sea: number;
	fronds: Frond[];
};
const art = await readdir(fileURLToPath(sea));

function sky(look: keyof typeof LOOKS): Buffer {
	const c = LOOKS[look];
	return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
<defs>
<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.top}"/><stop offset="1" stop-color="${c.bottom}"/></linearGradient>
<radialGradient id="s" cx=".62" cy=".34" r=".38"><stop offset="0" stop-color="${c.sun}" stop-opacity=".9"/><stop offset="1" stop-color="${c.sun}" stop-opacity="0"/></radialGradient>
</defs>
<rect width="100%" height="100%" fill="url(#g)"/>
<rect width="100%" height="100%" fill="url(#s)"/>
</svg>`);
}

/** The homepage island as one picture: the ocean from the sea line down, the sand and trunk, then
 *  each frond where palm.json puts it. */
async function island(look: keyof typeof LOOKS): Promise<Buffer> {
	const sea_top = Math.round((palm.sea / 100) * FRAME_H);
	const fronds = await Promise.all(
		palm.fronds.map(async (f, i) => {
			const name = art.find((n) => n.startsWith(`frond-${i}-${look}-`));
			if (!name) throw new Error(`sea art missing: frond ${i} (run pnpm --filter docs sea-art)`);
			const width = Math.round((f.width / 100) * FRAME_W);
			const height = Math.round((f.height / 100) * FRAME_H);
			return {
				input: await sharp(sea_file(name)).resize({ width, height, fit: 'fill' }).toBuffer(),
				left: Math.round((f.left / 100) * FRAME_W),
				top: Math.round((f.top / 100) * FRAME_H)
			};
		})
	);
	const ocean = await sharp(sea_file(`ocean-${look}-2880.webp`))
		.resize({ width: FRAME_W, height: FRAME_H - sea_top, fit: 'cover', position: 'top' })
		.toBuffer();
	return sharp({
		create: { width: FRAME_W, height: FRAME_H, channels: 4, background: '#0000' }
	})
		.composite([
			{ input: ocean, left: 0, top: sea_top },
			{ input: sea_file(`island-${look}-2880.webp`), left: 0, top: 0 },
			...fronds
		])
		.png()
		.toBuffer();
}

await mkdir(out_dir, { recursive: true });

for (const look of ['light', 'dark'] as const) {
	const frame = await sharp(await island(look))
		.extract({ left: FRAME_W - WIDTH, top: 0, width: WIDTH, height: FRAME_H })
		.toBuffer();
	await sharp(sky(look))
		.composite([
			{ input: frame, left: 0, top: HEIGHT - FRAME_H },
			{ input: sea_file(`grain-${look}.webp`), tile: true }
		])
		.flatten({ background: LOOKS[look].bottom })
		.jpeg({ quality: 86, mozjpeg: true })
		.toFile(fileURLToPath(new URL(`harbor-${look}.jpg`, out_dir)));
	console.log(`harbor-${look}.jpg`);
}
