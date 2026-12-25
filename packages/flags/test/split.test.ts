// `checkSplit` against a committed catalog snapshot (§7.7, §17.4): every change that moves assigned
// visitors under the same revision is an entry, and a monotone ramp is not.
import { expect, test } from 'vitest';
import { defineFlags } from '../src/index.ts';
import { checkSplit, type CatalogSnapshot } from '../src/testing.ts';

type Spec = {
	w?: Record<string, number>;
	holdout?: { pct: number; revision?: number };
	revision?: number;
	end?: number;
};

function declared(spec: Spec) {
	const flags = defineFlags({
		id: 'split',
		...(spec.holdout ? { holdout: spec.holdout } : {})
	} as never);
	flags.experiment('exp', {
		variants: spec.w ?? { control: 50, a: 25, b: 25 },
		...(spec.revision !== undefined ? { revision: spec.revision } : {}),
		...(spec.end !== undefined ? { schedule: { end: spec.end } } : {})
	});
	return flags;
}

async function snapshot(spec: Spec): Promise<CatalogSnapshot> {
	const flags = declared(spec);
	return { v: 1, instances: { split: await flags.catalog() } };
}

async function moved(before: Spec, after: Spec): Promise<string[]> {
	return (await checkSplit(declared(after) as never, await snapshot(before))).map((e) => e.change);
}

test('raising the last-declared treatment moves only control visitors and is not said', async () => {
	expect(await moved({}, { w: { control: 40, a: 25, b: 35 } })).toEqual([]);
});

test('changing a weight other than the last treatment is said without a new revision', async () => {
	expect(await moved({}, { w: { control: 40, a: 35, b: 25 } })).toEqual(['weights changed']);
	expect(await moved({}, { w: { control: 60, a: 25, b: 15 } })).toEqual(['weights changed']);
});

test('a weight change with a new revision is not said', async () => {
	expect(await moved({}, { w: { control: 40, a: 35, b: 25 }, revision: 1 })).toEqual([]);
});

test('raising a holdout while an experiment in its scope runs is said (#114)', async () => {
	expect(await moved({}, { holdout: { pct: 10 } })).toEqual(['holdout raised']);
	expect(await moved({ holdout: { pct: 10 } }, { holdout: { pct: 20 } })).toEqual([
		'holdout raised'
	]);
	expect(await moved({ holdout: { pct: 10 } }, { holdout: { pct: 10, revision: 1 } })).toEqual([
		'holdout raised'
	]);
});

test('raising a holdout over an experiment whose schedule has ended is not said', async () => {
	const end = Date.now() - 60_000;
	expect(await moved({ end }, { end, holdout: { pct: 10 } })).toEqual([]);
});

test('the catalog carries the split weights and the holdouts in scope', async () => {
	const [info] = await declared({ holdout: { pct: 10, revision: 2 } }).catalog();
	expect(info).toMatchObject({
		weights: [5000, 2500, 2500],
		holdouts: [{ of: 'split', pct: 10, revision: 2 }]
	});
});
