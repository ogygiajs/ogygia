/**
 * Draws the homepage's sea art and bakes it to WebP in src/lib/sea/ (committed: the site build never
 * runs this). Every piece is long raised lines, lit from the upper left: the island (sea swells, a
 * sand mound in contours, a palm with a ringed trunk and pinnate fronds), kelp, and the reef floor.
 * Drawn as SVG from a seeded random source, so a rerun gives the same files, then rasterised, because
 * a page of live SVG lighting filters is slow to paint on a phone. Re-run after changing a drawing:
 *
 *   pnpm --filter docs sea-art
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

type Pt = [number, number];
type View = [number, number, number, number];
type Tones = Record<string, string>;

const out_dir = new URL('../src/lib/sea/', import.meta.url);
const f1 = (n: number) => +n.toFixed(2);

function rng(seed: number) {
	return () => {
		seed |= 0;
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Raised lines: a line's alpha is its height, a fibre grain runs along it, and only the lines are kept. */
function relief(id: string, tone: string, scale: number, sheen: string) {
	return `<filter id="${id}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency=".006 .55" numOctaves="2" seed="${id.length * 7}" result="n"/>
<feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .22 0 0 0 0" result="na"/>
<feGaussianBlur in="SourceAlpha" stdDeviation=".35" result="b"/>
<feComposite in="b" in2="na" operator="arithmetic" k2="1" k3=".6" result="h"/>
<feDiffuseLighting in="h" surfaceScale="${scale}" lighting-color="#fff" result="L"><feDistantLight azimuth="235" elevation="42"/></feDiffuseLighting>
<feSpecularLighting in="h" surfaceScale="${scale}" specularConstant=".45" specularExponent="26" lighting-color="${sheen}" result="S"><feDistantLight azimuth="235" elevation="55"/></feSpecularLighting>
<feFlood flood-color="${tone}" result="t"/>
<feComposite in="t" in2="L" operator="arithmetic" k1=".7" k2=".45" result="c"/>
<feComposite in="S" in2="c" operator="arithmetic" k2=".35" k3="1" result="o"/>
<feComposite in="o" in2="SourceAlpha" operator="in"/>
</filter>`;
}

const group = (tone: string, body: string) =>
	`<g filter="url(#f-${tone})" stroke="#000" fill="none" stroke-linecap="round">${body}</g>`;

function svg(view: View, tones: Tones, body: string) {
	const { SHEEN, ...rest } = tones;
	const defs = Object.entries(rest)
		.map(([k, c]) => relief(`f-${k}`, c, k.startsWith('leaf') ? 2.6 : 3.2, SHEEN))
		.join('');
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view.join(' ')}"><defs>${defs}</defs>${body}</svg>`;
}

// ---------------------------------------------------------------- the island

const HZ = 200;
const H = 420;
const W0 = -1040;
const W1 = 400;
const CROWN: Pt = [276, 70];

/** A polyline through the points, as path data. */
const line = (pts: Pt[]) => `M${pts.map(([x, y]) => `${f1(x)} ${f1(y)}`).join('L')}`;

/**
 * One swell line from x0 to x1 that wraps: whatever runs past the right edge comes back in at the
 * left, and its wave has a whole number of periods across the width, so the strip tiles seamlessly
 * and the page can slide it forever.
 */
function swell(
	x0: number,
	x1: number,
	y: number,
	amp: number,
	k: number,
	ph: number,
	from: number,
	to: number
) {
	const W = x1 - x0;
	const at = (x: number): Pt => [x, y + Math.sin(((x - x0) / W) * Math.PI * 2 * k + ph) * amp];
	const run = (a: number, b: number) => {
		const pts: Pt[] = [];
		for (let x = a; x < b; x += 6) pts.push(at(x));
		pts.push(at(b));
		return line(pts);
	};
	if (to <= x1) return [run(from, to)];
	return [run(from, x1), run(x0, x0 + (to - x1))];
}

/** A band of sea, from y0 to y1 and x0 to x1, that tiles left to right. */
function sea(r: () => number, y0: number, y1: number, tone: string, x0 = W0, x1 = W1) {
	const s: string[] = [];
	const W = x1 - x0;
	let y = y0 + 1.2;
	while (y < y1) {
		const depth = (y - HZ) / (H - HZ);
		const w = 0.6 + depth * 1.4;
		const amp = 0.4 + depth * 2.2;
		const k = Math.round(W / (2 * Math.PI * (26 + r() * 30)));
		const ph = r() * 6.28;
		const start = x0 + r() * W;
		let x = start;
		while (x < start + W - 20) {
			const x2 = Math.min(start + W - 3, x + 40 + r() * 220);
			const wrap = (v: number) => (v >= x1 ? v - W : v);
			const a = wrap(x);
			const b = a + (x2 - x);
			const sw = f1(w * (0.75 + r() * 0.5));
			for (const d of swell(x0, x1, y, amp, k, ph, a, b))
				s.push(`<path d="${d}" stroke-width="${sw}"/>`);
			x = x2 + 3 + r() * 18 * (1 - depth * 0.6);
		}
		y += (1.4 + depth * depth * 3.6) * (0.8 + r() * 0.4);
	}
	return group(tone, s.join(''));
}

function mound(r: () => number) {
	const top = (x: number) =>
		HZ + 6 - Math.sin(Math.PI * Math.min(1, Math.max(0, (x - 130) / 262))) ** 0.8 * 30;
	const lit: string[] = [];
	const shade: string[] = [];
	for (let k = 0; k < 15; k++) {
		const pts: Pt[] = [];
		for (let x = 130 + k * 3.5; x <= 392 - k * 2.2; x += 3) {
			const y = Math.min(
				HZ + 7,
				top(x) + k * 2.1 * (0.55 + 0.45 * Math.sin((Math.PI * (x - 130)) / 262))
			);
			pts.push([x, y]);
		}
		const d = line(pts);
		const w = f1(1.1 + r() * 0.5);
		lit.push(`<path d="${d}" stroke-width="${w}" clip-path="url(#c-lit)"/>`);
		shade.push(`<path d="${d}" stroke-width="${w}" clip-path="url(#c-shade)"/>`);
	}
	return group('sand', lit.join('')) + group('shade', shade.join(''));
}

function trunk(r: () => number) {
	const s: string[] = [];
	for (let i = 0; i <= 54; i++) {
		const u = i / 54;
		const x = 262 + Math.sin(u * 2.5) * 13 + u * u * 10;
		const y = 186 - u * (186 - CROWN[1] - 3);
		const w = 6.2 - u * 3;
		s.push(
			`<path d="M${f1(x - w)} ${f1(y - 0.6)}q${f1(w)} ${f1(1.8 + r() * 0.6)} ${f1(w * 2)} ${f1(-0.4 + r() * 0.6)}" stroke-width="${f1(1.25 + r() * 0.35)}"/>`
		);
	}
	return group('trunk', s.join(''));
}

function frond(r: () => number, tip: Pt, bend: number, lmax: number, tone: string) {
	const c = CROWN;
	const dx = tip[0] - c[0];
	const dy = tip[1] - c[1];
	const L = Math.hypot(dx, dy);
	let nx = -dy / L;
	let ny = dx / L;
	if (ny > 0) [nx, ny] = [-nx, -ny];
	const q: Pt = [(c[0] + tip[0]) / 2 + nx * bend, (c[1] + tip[1]) / 2 + ny * bend];
	const pt = (u: number): Pt => [
		(1 - u) ** 2 * c[0] + 2 * (1 - u) * u * q[0] + u * u * tip[0],
		(1 - u) ** 2 * c[1] + 2 * (1 - u) * u * q[1] + u * u * tip[1]
	];
	const tan = (u: number): Pt => {
		const a: Pt = [
			2 * (1 - u) * (q[0] - c[0]) + 2 * u * (tip[0] - q[0]),
			2 * (1 - u) * (q[1] - c[1]) + 2 * u * (tip[1] - q[1])
		];
		const l = Math.hypot(...a);
		return [a[0] / l, a[1] / l];
	};
	const box = { x0: c[0], y0: c[1], x1: c[0], y1: c[1] };
	const grow = ([x, y]: Pt) => {
		box.x0 = Math.min(box.x0, x);
		box.y0 = Math.min(box.y0, y);
		box.x1 = Math.max(box.x1, x);
		box.y1 = Math.max(box.y1, y);
	};
	const rib: Pt[] = [];
	for (let i = 0; i <= 30; i++) rib.push(pt(i / 30));
	rib.forEach(grow);
	const s = [`<path d="${line(rib)}" stroke-width="1.7"/>`];
	for (let u = 0.07; u < 0.985; u += 0.026 + r() * 0.008) {
		const p = pt(u);
		const t = tan(u);
		for (const side of [1, -1]) {
			const n: Pt = [-t[1] * side, t[0] * side];
			const raw: Pt = [t[0] * 0.62 + n[0] * 0.78, t[1] * 0.62 + n[1] * 0.78 + 0.42];
			const l = Math.hypot(...raw);
			const d: Pt = [raw[0] / l, raw[1] / l];
			const len =
				lmax *
				Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 0.6 *
				(1 - u * 0.35) *
				(0.85 + r() * 0.3);
			const e: Pt = [p[0] + d[0] * len, p[1] + d[1] * len];
			const cx = p[0] + d[0] * len * 0.55;
			const cy = p[1] + d[1] * len * 0.55 - len * 0.12;
			grow(e);
			grow([cx, cy]);
			s.push(
				`<path d="M${f1(p[0])} ${f1(p[1])}Q${f1(cx)} ${f1(cy)} ${f1(e[0])} ${f1(e[1])}" stroke-width="${f1(1.05 + r() * 0.4)}"/>`
			);
		}
	}
	const pad = 4;
	return {
		body: group(tone, s.join('')),
		view: [box.x0 - pad, box.y0 - pad, box.x1 - box.x0 + pad * 2, box.y1 - box.y0 + pad * 2] as View
	};
}

/** Where the sea picture starts, from the top of the island picture: just above the horizon. */
const SEA_TOP = HZ - 4;

/** The island in layers: the sea on its own (it tiles, so the page can roll it), the sand and the
 *  trunk in one picture, and each frond on its own (with where it sits), so the page can sway it. */
function island(tones: Tones) {
	const r = rng(11);
	const clips = `<defs><clipPath id="c-lit"><rect x="0" y="0" width="276" height="300"/></clipPath><clipPath id="c-shade"><rect x="276" y="0" width="200" height="300"/></clipPath></defs>`;
	const water = [
		sea(r, HZ, HZ + 26, 'far'),
		sea(r, HZ + 26, HZ + 100, 'sea'),
		sea(r, HZ + 100, H + 4, 'deep')
	];
	const sand = mound(r);
	const ocean = svg([W0, SEA_TOP, W1 - W0, H - SEA_TOP], tones, water.join(''));
	const base = svg([W0, 0, W1 - W0, H], tones, `${clips}${sand}${trunk(r)}`);
	const fronds: [Pt, number, number, string][] = [
		[[186, 128], 30, 17, 'leafb'],
		[[360, 140], 32, 17, 'leafb'],
		[[200, 62], 20, 18, 'leaf'],
		[[352, 74], 24, 18, 'leaf'],
		[[250, 26], 10, 15, 'leafb'],
		[[316, 30], 12, 15, 'leaf'],
		[[226, 150], 24, 14, 'leaf'],
		[[330, 154], 22, 14, 'leaf']
	];
	const leaves = fronds.map(([tip, b, l, t]) => {
		const f = frond(r, tip, b, l, t);
		return { source: svg(f.view, tones, f.body), view: f.view };
	});
	return { ocean, base, leaves };
}

// ---------------------------------------------------------------- kelp and the reef

function kelp(r: () => number, x0: number, y0: number, h: number, sway: number, n: number) {
	const at = (u: number): Pt => [x0 + Math.sin(u * 3.1 + sway) * 14 * u + u * sway * 6, y0 - u * h];
	const pts: Pt[] = [];
	for (let i = 0; i <= 40; i++) pts.push(at(i / 40));
	const stipe = `<path d="${line(pts)}" stroke-width="2.2"/>`;
	const blades: string[] = [];
	for (let k = 0; k < n; k++) {
		const u = 0.12 + (k / n) * 0.86;
		const p = at(u);
		const side = k % 2 ? 1 : -1;
		const L = 34 + r() * 26 - u * 10;
		const ang = (side > 0 ? -0.5 : Math.PI + 0.5) + (r() - 0.5) * 0.3;
		const tip: Pt = [p[0] + Math.cos(ang) * L, p[1] + Math.sin(ang) * L - 8];
		for (let j = -2; j <= 2; j++) {
			const off = j * 1.6;
			const c: Pt = [(p[0] + tip[0]) / 2 + off * side, (p[1] + tip[1]) / 2 - 10 + off];
			blades.push(
				`<path d="M${f1(p[0])} ${f1(p[1])}Q${f1(c[0])} ${f1(c[1])} ${f1(tip[0] + j * 0.6)} ${f1(tip[1] + j * 1.2)}" stroke-width="${f1(0.9 + r() * 0.4)}"/>`
			);
		}
	}
	return { stipe, blades: blades.join('') };
}

/** A strip of open sea: the island's swells, seen close, for the page to lay along its rules. */
function waves(tones: Tones) {
	const r = rng(29);
	const s: string[] = [];
	const W = 1600;
	for (let y = 3; y < 62; y += 3 + r() * 1.6) {
		const k = Math.round(W / (2 * Math.PI * (30 + r() * 30)));
		const ph = r() * 6.28;
		const amp = 0.8 + r() * 1.2;
		const start = r() * W;
		for (let x = start; x < start + W - 20;) {
			const x2 = Math.min(start + W - 4, x + 60 + r() * 300);
			const a = x >= W ? x - W : x;
			const sw = f1(0.9 + r() * 0.8);
			for (const d of swell(0, W, y, amp, k, ph, a, a + (x2 - x)))
				s.push(`<path d="${d}" stroke-width="${sw}"/>`);
			x = x2 + 4 + r() * 16;
		}
	}
	return svg([0, 0, W, 64], tones, group('sea', s.join('')));
}

/** A clump of kelp: four swaying strands, for the page to tuck beside its boxes. */
function kelp_bed(tones: Tones) {
	const r = rng(3);
	const stipes: string[] = [];
	const blades: string[] = [];
	for (const [x, h, sw, n] of [
		[40, 560, 0.2, 13],
		[78, 470, 1.4, 11],
		[112, 590, 2.6, 14],
		[150, 400, 0.9, 9]
	]) {
		const k = kelp(r, x, 600, h, sw, n);
		stipes.push(k.stipe);
		blades.push(k.blades);
	}
	return svg(
		[0, 0, 190, 600],
		tones,
		group('kelpb', stipes.join('')) + group('kelp', blades.join(''))
	);
}

/** Branching coral: tubes that fork, each tube three parallel lines, a bead at each tip. */
function coral(tones: Tones) {
	const r = rng(9);
	const s: string[] = [];
	const branch = (x: number, y: number, ang: number, len: number, w: number, depth: number) => {
		const x2 = x + Math.cos(ang) * len;
		const y2 = y + Math.sin(ang) * len;
		const cx = (x + x2) / 2 + (r() - 0.5) * len * 0.3;
		const cy = (y + y2) / 2 + (r() - 0.5) * len * 0.2;
		const nx = -Math.sin(ang);
		const ny = Math.cos(ang);
		for (const o of [-w / 2, 0, w / 2])
			s.push(
				`<path d="M${f1(x + nx * o)} ${f1(y + ny * o)}Q${f1(cx + nx * o)} ${f1(cy + ny * o)} ${f1(x2 + nx * o * 0.75)} ${f1(y2 + ny * o * 0.75)}" stroke-width="${f1(Math.max(0.8, w * 0.34))}"/>`
			);
		if (depth <= 0 || len < 10) {
			s.push(`<circle cx="${f1(x2)}" cy="${f1(y2)}" r="${f1(w * 0.55)}" stroke-width="1.1"/>`);
			return;
		}
		const k = 2 + (r() > 0.7 ? 1 : 0);
		for (let i = 0; i < k; i++)
			branch(
				x2,
				y2,
				ang + (i - (k - 1) / 2) * (0.5 + r() * 0.3),
				len * (0.68 + r() * 0.15),
				w * 0.78,
				depth - 1
			);
	};
	branch(150, 300, -Math.PI / 2, 70, 9, 5);
	branch(110, 300, -Math.PI / 2 - 0.4, 50, 7, 4);
	branch(196, 300, -Math.PI / 2 + 0.45, 52, 7, 4);
	return svg([0, 0, 300, 300], tones, group('coral', s.join('')));
}

/** A sea fan: fine ribs fanning from one foot, crossed by bowed rings. */
function fan(tones: Tones) {
	const r = rng(21);
	const s: string[] = [];
	const F: Pt = [150, 290];
	for (let i = 0; i < 26; i++) {
		const a = -Math.PI + 0.35 + (i / 25) * (Math.PI - 0.7);
		const L = 210 + r() * 40;
		s.push(
			`<path d="M${F[0]} ${F[1]}Q${f1(F[0] + Math.cos(a) * L * 0.5 + (r() - 0.5) * 12)} ${f1(F[1] + Math.sin(a) * L * 0.5)} ${f1(F[0] + Math.cos(a) * L)} ${f1(F[1] + Math.sin(a) * L)}" stroke-width="${f1(1 + r() * 0.5)}"/>`
		);
	}
	for (let k = 1; k < 14; k++) {
		const pts: Pt[] = [];
		for (let i = 0; i <= 30; i++) {
			const a = -Math.PI + 0.35 + (i / 30) * (Math.PI - 0.7);
			const rr = k * 17 + Math.sin(i * 1.7 + k) * 3;
			pts.push([F[0] + Math.cos(a) * rr, F[1] + Math.sin(a) * rr]);
		}
		s.push(`<path d="${line(pts)}" stroke-width=".8"/>`);
	}
	s.push('<path d="M150 290L150 300" stroke-width="5"/>');
	return svg([-92, 30, 484, 272], tones, group('fan', s.join('')));
}

function reef(tones: Tones) {
	const r = rng(41);
	const bed: string[] = [];
	const coral: string[] = [];
	const blades: string[] = [];
	const stipes: string[] = [];
	for (let k = 0; k < 10; k++) {
		const pts: Pt[] = [];
		for (let x = -10; x <= 1610; x += 8)
			pts.push([x, 150 + k * 5 + Math.sin(x / 90 + k) * 6 + Math.sin(x / 31) * 2]);
		bed.push(`<path d="${line(pts)}" stroke-width="${f1(1 + r() * 0.5)}"/>`);
	}
	const branch = (x: number, y: number, ang: number, len: number, w: number, depth: number) => {
		const x2 = x + Math.cos(ang) * len;
		const y2 = y + Math.sin(ang) * len;
		const nx = -Math.sin(ang);
		const ny = Math.cos(ang);
		for (const o of [-w / 2, 0, w / 2])
			coral.push(
				`<path d="M${f1(x + nx * o)} ${f1(y + ny * o)}L${f1(x2 + nx * o * 0.75)} ${f1(y2 + ny * o * 0.75)}" stroke-width="${f1(Math.max(0.7, w * 0.3))}"/>`
			);
		if (depth <= 0) return;
		for (let i = 0; i < 2; i++)
			branch(x2, y2, ang + (i - 0.5) * (0.6 + r() * 0.3), len * 0.72, w * 0.78, depth - 1);
	};
	for (let x = 40; x < 1600; x += 70 + r() * 90) {
		const y = 152 + Math.sin(x / 90) * 6;
		if (r() < 0.45) branch(x, y, -Math.PI / 2 + (r() - 0.5) * 0.3, 26 + r() * 16, 6, 4);
		else {
			const k = kelp(r, x, y + 4, 90 + r() * 70, r() * 3, 6);
			blades.push(k.blades);
			stipes.push(k.stipe);
		}
	}
	return svg(
		[0, 0, 1600, 200],
		tones,
		group('sand', bed.join('')) +
			group('kelpb', stipes.join('')) +
			group('kelp', blades.join('')) +
			group('coral', coral.join(''))
	);
}

// ---------------------------------------------------------------- tones and output

const ISLAND: Record<'light' | 'dark', Tones> = {
	light: {
		far: '#8cc4a8',
		sea: '#2f8c66',
		deep: '#17694a',
		sand: '#cdbb8e',
		shade: '#a8946a',
		trunk: '#76603c',
		leaf: '#1f9a62',
		leafb: '#11744a',
		SHEEN: '#fffdf0'
	},
	dark: {
		far: '#2c6a50',
		sea: '#2a8a63',
		deep: '#1a6a4c',
		sand: '#a8987a',
		shade: '#7a6c50',
		trunk: '#6a5636',
		leaf: '#4fcf94',
		leafb: '#2ba06f',
		SHEEN: '#e0fff2'
	}
};
/** The night sky's moon: a full moon in level lines, like the sea it lights, with its dark seas in a
 *  duller tone. It sits up and to the left of the palm, where the light on everything comes from. */
function moon(tones: Tones) {
	const r = rng(5);
	const R = 46;
	const lines: string[] = [];
	const mare: string[] = [];
	const seas: [number, number, number, number][] = [
		[40, 36, 15, 10],
		[60, 44, 11, 9],
		[44, 62, 13, 8],
		[64, 64, 7, 6]
	];
	const dark = (x: number, y: number) =>
		seas.some(([cx, cy, rx, ry]) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1);
	for (let y = 50 - R + 1.4; y < 50 + R; y += 1.7 + r() * 0.4) {
		const hw = Math.sqrt(R * R - (y - 50) ** 2) - 0.6;
		if (hw < 1.5) continue;
		let x = 50 - hw;
		while (x < 50 + hw) {
			const x2 = Math.min(50 + hw, x + 2 + r() * 3);
			const amp = 0.25 * r();
			const d = `M${f1(x)} ${f1(y)}Q${f1((x + x2) / 2)} ${f1(y - amp)} ${f1(x2)} ${f1(y)}`;
			const path = `<path d="${d}" stroke-width="${f1(0.75 + r() * 0.35)}"/>`;
			(dark((x + x2) / 2, y) ? mare : lines).push(path);
			x = x2 + (dark((x + x2) / 2, y) ? 0.6 : 0.3);
		}
	}
	return svg([0, 0, 100, 100], tones, group('moon', lines.join('')) + group('mare', mare.join('')));
}
/** The moon shines on the night sea only. */
const MOON: Tones = { moon: '#eef6e6', mare: '#a9c2ae', SHEEN: '#ffffff' };
/** Kelp and the reef always sit in deep water, so they have one set of tones for both themes. */
const DEEP: Tones = {
	kelp: '#5fae6a',
	kelpb: '#3f8a4c',
	coral: '#3fbf86',
	fan: '#4fae8a',
	sand: '#5a7a66',
	SHEEN: '#e0fff2'
};

async function bake(name: string, source: string, widths: number[]) {
	for (const width of widths) {
		const png = new Resvg(source, { fitTo: { mode: 'width', value: width } }).render().asPng();
		const webp = await sharp(png).webp({ quality: 78, alphaQuality: 90, effort: 6 }).toBuffer();
		const file = `${name}-${width}.webp`;
		await writeFile(new URL(file, out_dir), webp);
		console.log(`${file.padEnd(28)} ${webp.length} B`);
	}
}

await mkdir(out_dir, { recursive: true });

/** The island picture's width over its height, the crown as percents of it, and each frond's box as
 *  percents of it with the crown it turns about as percents of its own box: palm.json, read by the
 *  homepage. */
const pct = (n: number) => +(n * 100).toFixed(3);
const palm: { left: number; top: number; width: number; height: number; ox: number; oy: number }[] =
	[];
for (const look of ['light', 'dark'] as const) {
	const { ocean, base, leaves } = island(ISLAND[look]);
	await bake(`island-${look}`, base, [1440, 2880]);
	await bake(`ocean-${look}`, ocean, [1440, 2880]);
	for (const [i, leaf] of leaves.entries()) {
		const [x, y, w, h] = leaf.view;
		await bake(`frond-${i}-${look}`, leaf.source, [Math.round(w * (2880 / (W1 - W0)))]);
		if (look === 'light')
			palm.push({
				left: pct((x - W0) / (W1 - W0)),
				top: pct(y / H),
				width: pct(w / (W1 - W0)),
				height: pct(h / H),
				ox: pct((CROWN[0] - x) / w),
				oy: pct((CROWN[1] - y) / h)
			});
	}
}
const layout = {
	ratio: +((W1 - W0) / H).toFixed(4),
	crown: { x: pct((CROWN[0] - W0) / (W1 - W0)), y: pct(CROWN[1] / H) },
	sea: pct(SEA_TOP / H),
	fronds: palm
};
await writeFile(new URL('palm.json', out_dir), `${JSON.stringify(layout, null, '\t')}\n`);
await bake('reef', reef(DEEP), [1440, 2880]);
await bake('kelp', kelp_bed(DEEP), [380]);
await bake('coral', coral(DEEP), [480]);
await bake('fan', fan(DEEP), [720]);
await bake('moon', moon(MOON), [160, 320]);
for (const look of ['light', 'dark'] as const)
	await bake(`waves-${look}`, waves(ISLAND[look]), [1440, 2880]);
