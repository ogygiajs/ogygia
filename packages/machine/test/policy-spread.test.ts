// How far the standard policy spreads the retries of senders that failed together (#2966). One
// thousand senders fail at the same moment, through the real `policy` and `backoffAfter`, on a
// seeded rng and a virtual clock, and the retries per 10 ms are counted.
import { describe, expect, it } from 'vitest';
import { backoffAfter, policy, type Policy } from '../src/index.ts';

const SENDERS = 1000;
const OUTAGE_MS = 3000;
const BUCKET_MS = 10;

/** mulberry32: a small seeded generator, so a failing seed replays exactly. */
function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Every sender's first try fails at 0; each retry fails while the outage lasts. Returns the most
 *  retries in one 10 ms bucket, and the share of senders that gave up before the outage ended. */
function through_outage(p: Policy, seed: number): { peak: number; gave_up: number } {
	const random = rng(seed);
	const buckets = new Map<number, number>();
	let gave_up = 0;
	for (let sender = 0; sender < SENDERS; sender++) {
		let now = 0;
		for (let tried = 1; ; tried++) {
			if (tried === p.attempts) {
				gave_up++;
				break;
			}
			now += backoffAfter(p, tried, random());
			const bucket = Math.floor(now / BUCKET_MS);
			buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);
			if (now >= OUTAGE_MS) break;
		}
	}
	return { peak: Math.max(...buckets.values()), gave_up: gave_up / SENDERS };
}

describe('the standard policy spreads retries after an outage (#2966)', () => {
	const SEEDS = [1, 7, 42, 2966, 90210];
	const NARROW = policy({ jitter: 0.2 });

	it('a thousand senders failing together retry at most 150 per 10 ms at the peak', () => {
		for (const seed of SEEDS) {
			const { peak } = through_outage(policy.standard, seed);
			expect(peak, `seed ${seed}`).toBeLessThanOrEqual(150);
		}
	});

	it('the old narrow spread of a fifth sends more than 150 per 10 ms at the peak', () => {
		for (const seed of SEEDS) {
			expect(through_outage(NARROW, seed).peak, `seed ${seed}`).toBeGreaterThan(150);
		}
	});

	it('spreading wider makes no sender give up before the outage ends, though spreading all the way does', () => {
		for (const seed of SEEDS) {
			expect(through_outage(policy.standard, seed).gave_up, `seed ${seed}`).toBe(0);
			expect(through_outage(NARROW, seed).gave_up, `seed ${seed}`).toBe(0);
			expect(through_outage(policy({ jitter: 1 }), seed).gave_up, `seed ${seed}`).toBeGreaterThan(
				0
			);
		}
	});

	it('is 4 tries after 0.2 s, 1 s and 5 s, each cut by up to half, all within 30 s', () => {
		expect(policy.standard).toEqual({
			attempts: 4,
			backoff: [200, 1000, 5000],
			jitter: 0.5,
			deadline: 30_000
		});
	});
});
