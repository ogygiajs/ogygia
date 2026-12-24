/**
 * Cache (the JSDoc of src/cache.ts, ruling O58) on the real `cache()`, every set at stamp 0: max 2,
 * each value weighing 1, k1's values pinned, kept 10 ms, its owner a real scope. Past max the
 * values past their age go first ('age'), then the least recently used not pinned ('size'); a set
 * that only pinned values could make room for answers false and lets none go for size. The stamps
 * are cache-stamps.anumana.ts.
 */
import { defineModel, defineSpec, type Fresh } from 'anumana';
import {
	ALWAYS,
	Cached,
	clear_all,
	delete_value,
	end_cache,
	EVENTUALLY,
	get_value,
	has_value,
	INITIAL,
	live_entries,
	make_cached,
	OUTSIDE,
	peek_value,
	set_value,
	time_passes,
	type S
} from './cache-parts.ts';

/** The keys (cache-parts.ts `Key`): anumana lists an argument's values from a type of this file. */
type Key = 'k1' | 'k2' | 'k3';

const spec = defineSpec({
	of: Cached,
	state: INITIAL,
	actions: {
		set: (s: S, key: Key, value: Fresh, options: { stamp: 0 }) =>
			set_value(s, key, value, options.stamp),
		get: (s: S, key: Key) => get_value(s, key),
		peek: (s: S, key: Key) => peek_value(s, key),
		has: (s: S, key: Key) => has_value(s, key),
		delete: (s: S, key: Key) => delete_value(s, key),
		clear: clear_all,
		entries: live_entries,
		size: (s: S) => s.held.length,
		weight: (s: S) => s.held.length,
		end: end_cache
	},
	world: { 'time passes': time_passes },
	outside: OUTSIDE,
	always: ALWAYS,
	eventually: EVENTUALLY
});

export default defineModel({
	spec,
	create: make_cached,
	world: { 'time passes': Cached.tick },
	limits: { steps: 7, each: { set: 3, 'time passes': 2 } }
});
