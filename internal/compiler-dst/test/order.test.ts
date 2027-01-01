import { describe, test, expect } from 'vitest';
import { memory_fs } from '../../../packages/compiler/src/index.ts';
import { shuffled } from '../src/order.ts';

const files = (names: Record<string, readonly string[]>): Record<string, string> =>
	Object.fromEntries(
		Object.entries(names).flatMap(([dir, xs]) => xs.map((x) => [`/${dir}/${x}.ts`, x]))
	);
const NAMES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const SEEDS = Array.from({ length: 50 }, (_, i) => i * 7919 + 1);
const names = (l: ReturnType<ReturnType<typeof shuffled>['list']>) => l?.map((e) => e.name);

describe('a seeded listing is keyed by its directory, not by what was listed before', () => {
	test("a directory's listing order does not change when another directory is listed first", () => {
		const disk = memory_fs(files({ a: NAMES, b: NAMES }));
		for (const seed of SEEDS) {
			const alone = names(shuffled(disk, seed).list('/b'));
			const after = shuffled(disk, seed);
			after.list('/a');
			expect(names(after.list('/b')), `seed ${seed}`).toEqual(alone);
		}
	});

	test("removing one file keeps the order of the directory's other files", () => {
		const all = memory_fs(files({ a: NAMES }));
		const less = memory_fs(files({ a: NAMES.filter((x) => x !== 'c') }));
		for (const seed of SEEDS) {
			const kept = names(shuffled(all, seed).list('/a'))!.filter((x) => x !== 'c.ts');
			expect(names(shuffled(less, seed).list('/a')), `seed ${seed}`).toEqual(kept);
		}
	});
});
