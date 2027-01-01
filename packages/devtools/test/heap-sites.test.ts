import { describe, expect, it } from 'vitest';
import { heap_sites, type AllocSite } from '../src/profiler/gc.ts';
import type { HeapNode } from '../src/profiler/analyze.ts';

const COLLIDE_IN_FNV32_UNDER_ROOT = ['f51wu', 'fktfa'] as const;

const frame = (functionName: string, url = '/app/a.js', lineNumber = 2) => ({
	functionName,
	url,
	lineNumber,
	columnNumber: 0
});

describe('heap sites', () => {
	it('two sites whose stacks collide in a 32-bit hash stay two sites', () => {
		const [x, y] = COLLIDE_IN_FNV32_UNDER_ROOT;
		const head: HeapNode = {
			callFrame: frame('(root)', '', 0),
			selfSize: 0,
			children: [
				{ callFrame: frame(x), selfSize: 100 },
				{ callFrame: frame(y), selfSize: 7 }
			]
		};
		const dict: Record<string, AllocSite> = {};
		const sites = heap_sites(head, dict);
		expect([...sites.values()].sort((a, b) => a - b)).toEqual([7, 100]);
		expect(
			Object.values(dict)
				.map((d) => d.name)
				.sort()
		).toEqual([x, y]);
	});

	it('a site name holding the key separator is not another site', () => {
		const head: HeapNode = {
			callFrame: frame('(root)', '', 0),
			selfSize: 0,
			children: [
				{ callFrame: frame('a|/b', '/c.js', 1), selfSize: 1 },
				{ callFrame: frame('a', '/b|/c.js', 1), selfSize: 2 }
			]
		};
		expect(heap_sites(head, {}).size).toBe(2);
	});
});
