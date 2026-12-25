// Preloaded with `--import` into every build and server the old-against-new check (old-new.ts)
// starts, so both trees run at one instant and roll the same dice:
//   - the wall clock is frozen: Kit's default `version.name` is the build's `Date.now()`, and a
//     capability's expiry (prerendered or rendered) is read from the clock;
//   - `Math.random` is seeded: a fixture that stamps a page with it once per process (the palaestra's
//     /about) draws the same number in both.
// Timers (`setTimeout`, `performance.now`) keep real time; `crypto` keeps its own randomness (what it
// draws per response varies between two asks of one route, and the check masks that).
const FROZEN_AT = Date.UTC(2026, 0, 1);
const RealDate = Date;

globalThis.Date = new Proxy(RealDate, {
	construct: (target, args, new_target) =>
		Reflect.construct(target, args.length ? args : [FROZEN_AT], new_target),
	apply: () => new RealDate(FROZEN_AT).toString(),
	get: (target, key, receiver) =>
		key === 'now' ? () => FROZEN_AT : Reflect.get(target, key, receiver)
});

// mulberry32, from a fixed seed
let state = 0x6f6c646e;
Math.random = () => {
	state = (state + 0x6d2b79f5) | 0;
	let t = Math.imul(state ^ (state >>> 15), 1 | state);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
