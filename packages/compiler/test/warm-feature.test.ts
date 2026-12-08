// THE WARM FEATURE (link/runtime-entry.ts `warm`): an island module's `import()` started before its
// region needs it (a hover over an island that sleeps, a router read of a fetched page; core
// runtime/island-warm.ts). An island woken on `load` is already loading when the boot runs, so a
// build whose every island wakes on `load` (or is a lake) has nothing to warm, and ships no warm
// (#2587).
import { describe, expect, test } from 'vitest';
import {
	generateFeatureCodeSource,
	generateRuntimeFlagsSource,
	resolveFeatures,
	type RuntimeMarks
} from '../src/link/runtime-entry.ts';
import { F_WARM } from '@ogygia/core/contract';

const marks = (m: Partial<RuntimeMarks>): RuntimeMarks => ({ complete: true, ...m });
const has_warm = (m: Partial<RuntimeMarks>): boolean => resolveFeatures(marks(m)).includes('warm');

describe('the warm ships where an island can sleep past the boot', () => {
	test.each<[string, Partial<RuntimeMarks>]>([
		['an island woken by a gesture', { hydrate: ['interaction'] }],
		['an island woken when idle', { hydrate: ['load', 'idle'] }],
		['an island woken on screen', { hydrate: ['visible'] }],
		['an island woken by a media query', { hydrate: ['(min-width: 600px)'] }],
		['the router (it warms the islands of a page it fetched)', { hydrate: ['load'], router: true }],
		["a held region (region()'s wake is a runtime value)", { live: true }],
		["a peer's regions (federation)", { foreign: true }]
	])('%s', (_, m) => {
		expect(has_warm(m)).toBe(true);
	});

	test.each<[string, Partial<RuntimeMarks>]>([
		["islands woken on 'load' only", { hydrate: ['load'] }],
		["'load' islands beside lakes", { hydrate: ['load', 'none'], lakes: true }],
		['no region at all', {}]
	])('and not with %s', (_, m) => {
		expect(has_warm(m)).toBe(false);
	});

	test("the word holds the warm's bit and the feature code its module exactly when it ships, and always without marks", () => {
		const word = (m: RuntimeMarks, all = false) =>
			Number(/HAS = (\d+);/.exec(generateRuntimeFlagsSource(m, '/rt', all))![1]);
		expect(word(marks({ hydrate: ['visible'] })) & F_WARM).toBe(F_WARM);
		expect(word(marks({ hydrate: ['load'] })) & F_WARM).toBe(0);
		expect(word({}, true) & F_WARM).toBe(F_WARM);
		expect(generateFeatureCodeSource(marks({ hydrate: ['visible'] }), '/rt')).toContain(
			'export * as warm from "/rt/island-warm.js";'
		);
		expect(generateFeatureCodeSource(marks({ hydrate: ['load'] }), '/rt')).toContain(
			'export const warm = null;'
		);
	});
});
