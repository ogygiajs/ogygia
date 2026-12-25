/**
 * KeyedRegistry: the promise of `registry.keyed()` in packages/machine/src/registry.ts, on anumana
 * v7 §16-§28. Replaces designs/KeyedRegistry.tla and its lines in promises/RegistryPromise.tla.
 *
 * The same file as Registry, so the same unit: its spec lives in Registry.anumana.ts beside
 * `registrySpec` (`registry.keyed` is a static of `registry`, §26.10 item 7), and this model extends
 * `registryBase` with its scenario. Marks in registry.ts run in both files' models and are caught
 * if either catches them (§26).
 *
 * The promise (registry.ts's JSDoc and RegistryPromise.tla):
 * - a key holds its newest set whose owner is open and whose removal has not run; a set with an
 *   owner already ended is refused and changes nothing;
 * - another owner's end never takes a definition it does not hold, nor does the removal of a set
 *   the key has since replaced;
 * - the order is the order last set: a key set again moves to the back.
 *
 * §27: the first set of 'x' is a script (the set, a pause, its removal), so the removal is always
 * of that set and may come after the key was set again (old_removal_takes_new). Depth (§26.5): sync
 * steps only; 9 steps, within the base's 11.
 *
 * Held: this file runs only once anumana ships its v7 builder (see vitest.config.ts).
 */
import { caller } from 'anumana';
import { registry } from '../../../src/registry.ts';
import { Life } from '../../../src/scope.ts';
import { registryBase } from './Registry.anumana.ts';

export default registryBase
	/** One key set by two owners in turn, removals old and new, ends in any order, a set to an
	 *  ended owner. */
	.scenario('a key set again', (s) =>
		s
			.setup(() => {
				const gone = new Life();
				gone.close();
				return { k: registry.keyed<string, number>(), a: new Life(), b: new Life(), gone };
			})
			.callers(({ k, a, b, gone }) => ({
				/** Its removal may come after `again` set 'x': it must not take b's. */
				first: async () => {
					const off = k.set('x', 1, a);
					await caller.later();
					off();
				},
				y: async () => k.set('y', 2, a),
				again: async () => k.set('x', 3, b),
				/** Refused: its owner has ended. */
				late: async () => k.set('x', 4, gone),
				a_ends: async () => a.close(),
				b_ends: async () => b.close(),
				getter: async () => k.get('x'),
				walker: async () => [...k.entries()]
			}))
	);
