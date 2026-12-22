import { expect, test } from 'vitest';
import { checkCatalogs, splitOf, testRequest } from '@ogygia/flags/testing';
import { flags, hero, home, promo } from './flags';

const ids = Array.from({ length: 20_000 }, (_, i) => `visitor-${String(i).padStart(5, '0')}`);

test('every declared flag agrees with what each catalog adapter lists', async () => {
	expect(await checkCatalogs(flags)).toEqual([]);
});

test('the layer has lanes left for another experiment', () => {
	expect(home.free()).toEqual([[80, 100]]);
});

test('the bold hero reaches half its lanes, less the holdout', () => {
	// lanes [0, 50) of 100, 10% held out, half of the rest bold: 0.5 × 0.9 × 0.5
	expect(splitOf(hero, ids).bold).toBeCloseTo(0.225, 1);
});

test('no visitor is assigned to both experiments of the layer', async () => {
	for (const browser of ids.slice(0, 200)) {
		const t = testRequest(flags, { browser });
		await flags.read(t.event, { hero, promo });
		const assigned = t.decisions().filter((d) => d.by === 'weights');
		expect(assigned.length).toBeLessThanOrEqual(1);
	}
});

test('a held-out visitor reads control in both experiments', async () => {
	const t = testRequest(flags, { browser: 'visitor-00001', qa: { as: { holdout: true } } });
	expect(await flags.read(t.event, { hero, promo })).toEqual({ hero: 'control', promo: 'none' });
	expect(t.decisions().map((d) => d.by)).toEqual(['holdout', 'holdout']);
});
