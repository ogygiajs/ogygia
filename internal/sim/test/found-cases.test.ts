// A kept found test asserts the case it is for (#2993). A seed's workload and fates move as the
// simulator grows: a test that pinned `run(seed, n)` and only expected its finding gone kept passing
// once its seed stopped reaching the bug, testing nothing. Each test in test/found that runs a seed
// says what its run must still do (`expect(…, 'the case it is for: …')`), or at least that every
// step its plan names still found its element (`res.missed`), so a drift fails it instead of
// emptying it.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { regression_test } from '../src/shrink.ts';

const FOUND = new URL('./found/', import.meta.url);

/** A run of a seed (the CLI's `run(`), not a world loop's `loop.run(`. */
const RUNS_A_SEED = /(?<![.\w])run\(/;
/** An assertion on what the run did: its case, or its plan's steps. */
const ASSERTS_CASE = /the case it is for|\.missed\b/;

/** What `src` still lacks: it runs a seed and asserts nothing about what that run did. */
const unasserted = (src: string): boolean => RUNS_A_SEED.test(src) && !ASSERTS_CASE.test(src);

describe('a kept found test', () => {
	it('that runs a seed asserts the case it is for, so a seed that stopped reaching its bug fails it', () => {
		const files = readdirSync(FOUND).filter((f) => f.endsWith('.test.ts'));
		expect(files.length).toBeGreaterThan(0);
		const lacking = files.filter((f) => unasserted(readFileSync(new URL(f, FOUND), 'utf8')));
		expect(lacking, 'each asserts `res.missed` or an `expect(…, "the case it is for: …")`').toEqual(
			[]
		);
	});

	it('written by a shrink asserts its case from the start', () => {
		const src = regression_test({
			name: 'stuck-abc123',
			app: 'apps/palaestra',
			gen: null,
			seed: 5,
			plan: { actions: [{ kind: 'reload', tab: 0 }] },
			oracle: 'stuck',
			signature: 'abc123',
			detail: 'at rest: https://app.test/p1: still hole#1 fetching',
			actions: ['tab 0: reload']
		});
		expect(unasserted(src)).toBe(false);
	});

	it('that pins a run and only expects its finding gone is caught', () => {
		expect(
			unasserted(
				"const r = await run(7, 40);\nexpect(r.broken.filter((b) => signature(b) === 'x')).toEqual([]);"
			)
		).toBe(true);
		expect(unasserted('await world.loop.run(5_000);')).toBe(false);
	});
});
