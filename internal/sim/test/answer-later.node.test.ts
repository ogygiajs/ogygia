// A hole's try that buggify fails (a 429 "later", a batch refused, broken, stalled or lost) is tried
// again, and its answer stands: the points that fail a try fire at most twice in a document, counted
// together, so no hole's three tries all fail, and a hole on its fallback at rest (or a page saying
// `region_fetch_failed`) is a retry that broke, never a give-up the points caused (gen 191, seeds
// 2-8: three 429s in a row gave up on n37, and fallback_stands could not tell that from a hole that
// never asks again; seed 1000078442, #2758: three refused batches in a row gave up on both holes of
// /bench-cms/holes, and the page said so). Needs the palaestra build.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buggify } from '@ogygia/machine';
import { describe, expect, it } from 'vitest';
import { fallback_stands } from '../src/oracles.ts';
import { World } from '../src/world.ts';

const OUTPUT = fileURLToPath(
	new URL('../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

/** Loads `path` with buggify aimed at `points` (each fires whenever it may), and waits for rest. */
async function load(path: string, points: string[]) {
	const world = await World.make({
		seed: 1,
		builds: [{ id: 'v1', output: OUTPUT }],
		buggify: { on: 1, fires: 1, aim: points }
	});
	const tab = world.tab(world.visitor('v'));
	await world.go(tab, 'goto', path);
	await world.quiesce();
	await world.loop.run(60_000);
	await world.quiesce();
	return { world, tab };
}

describe.skipIf(!built)('a hole whose tries buggify fails', () => {
	it('answered later fires at most twice in a document, so every hole that asks again answers', async () => {
		const { world, tab } = await load('/defer-timing', ['hole.answer-later']);
		try {
			expect(world.buggified.get('hole.answer-later')?.fired).toBe(2);
			const doc = tab.page.mainFrame.document as unknown as Document;
			expect(doc.querySelector('[data-fallback-idle]')).toBe(null);
			expect(fallback_stands(tab, world)).toBe(null);
		} finally {
			await world.end();
		}
	});

	it('refused batches and answers later fail at most two tries in a document together, so no hole gives up', async () => {
		// (each point asked as often as a page of many holes might, drawn straight from the world
		// with no page to load: one realm stands for one document)
		const points = [
			'hole.answer-later',
			'batch.refused',
			'batch.fetch-fails',
			'batch.body-breaks',
			'batch.body-stalls',
			'batch.part-lost'
		];
		const world = await World.make({
			seed: 1,
			builds: [{ id: 'v1', output: OUTPUT }],
			buggify: { on: 1, fires: 1, aim: points }
		});
		try {
			const fired = (): number =>
				points.reduce((n, p) => n + (world.buggified.get(p)?.fired ?? 0), 0);
			for (let i = 0; i < 5; i++) for (const p of points) buggify.fires(p);
			expect(fired()).toBe(2);
		} finally {
			await world.end();
		}
	});
});
