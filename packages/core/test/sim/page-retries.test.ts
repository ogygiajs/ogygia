// SIMULATION of a page's shared hole retries (src/runtime/hole-retries.ts, #2371). Holes of one page
// ask at once; each request fails or answers as its input says, whenever the scheduler picks (a slow
// answer, one landing while the page's next try is due, one after a hole left), or not within the
// time the server may take for one region (`stream`), when it fails, just after the page stopped
// waiting for it; holes leave, are scrolled away (the page's try sends nothing until they are seen
// again), the page ends, time passes, in every order. In every run:
// - no hole asks more often than the policy's tries;
// - every hole ends filled, given up or gone: none is left waiting, no timer is left behind;
// - a blip (at most two failed requests, or the server down for the first asks only, however slow
//   its answers after within that time) leaves every hole that stayed filled.
import { describe, it } from 'vitest';
import { fc, simulate, type SimStep } from '@ogygia/config/sim';
import { policy, rootLife } from '@ogygia/machine';
import { HoleRetries } from '../../src/runtime/hole-retries.ts';
import { stream } from '../../src/policies.ts';
import { PRIMITIVE_RUNS, server_rules_hold } from './_server.ts';

const rule = policy({
	attempts: 3,
	backoff: [50, 100],
	jitter: 0,
	deadline: Infinity,
	budget: { share: 0.2, floor: 2, window: 60_000 }
});

type Step = { kind: 'leave' | 'away' | 'back'; hole: number } | { kind: 'end' } | { kind: 'wait' };

const step: fc.Arbitrary<Step> = fc.oneof(
	{ weight: 3, arbitrary: fc.record({ kind: fc.constant('wait' as const) }) },
	{
		weight: 2,
		arbitrary: fc.record({ kind: fc.constant('leave' as const), hole: fc.nat({ max: 4 }) })
	},
	{
		weight: 2,
		arbitrary: fc.record({ kind: fc.constant('away' as const), hole: fc.nat({ max: 4 }) })
	},
	{
		weight: 1,
		arbitrary: fc.record({ kind: fc.constant('back' as const), hole: fc.nat({ max: 4 }) })
	},
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant('end' as const) }) }
);

type Hole = {
	readonly key: object;
	readonly together: boolean;
	readonly at_least: number;
	readonly stop: AbortController;
	away: boolean;
	seen: () => void;
	asks: number;
	state: 'asking' | 'waiting' | 'filled' | 'failed' | 'gone';
};

describe("a page's hole retries, simulated", () => {
	it('every hole ends filled, given up or gone, within its tries, and a blip fills every hole', async () => {
		await simulate.check(
			[
				fc.array(fc.record({ together: fc.boolean(), at_least: fc.constantFrom(0, 0, 120) }), {
					minLength: 1,
					maxLength: 5
				}),
				/** whether each request (in the order they go out) fails: at random, or the first
				 *  ones (the server down, then back) */
				fc.oneof(
					fc.array(fc.boolean(), { minLength: 24, maxLength: 24 }),
					fc.nat({ max: 5 }).map((down) => Array.from({ length: 24 }, (_, n) => n < down))
				),
				fc.array(step, { maxLength: 6 })
			],
			async (sim, shapes, fails, steps) => {
				server_rules_hold(sim);
				const page = rootLife();
				const retries = new HoleRetries(rule, page);
				let requests = 0;
				let failed = 0;
				let late = 0;
				const holes: Hole[] = shapes.map((s) => ({
					key: {},
					together: s.together,
					at_least: s.at_least,
					stop: new AbortController(),
					away: false,
					seen: () => {},
					asks: 0,
					state: 'asking'
				}));

				async function ask(h: Hole, i: number): Promise<void> {
					retries.tried();
					for (;;) {
						h.state = 'asking';
						h.asks++;
						const n = requests++;
						const fails_now = fails[n % fails.length];
						let timer: ReturnType<typeof setTimeout> | undefined;
						const ok = await Promise.race([
							sim
								.later(
									`request ${n} (hole ${i}) ${fails_now ? 'fails' : 'answers'}`,
									() => !fails_now
								)
								.then((answer) => {
									clearTimeout(timer);
									return answer;
								}),
							new Promise<boolean>((resolve) => {
								timer = setTimeout(() => {
									late++;
									resolve(false);
								}, stream.deadline + 1);
							})
						]);
						if (!ok) failed++;
						if (h.stop.signal.aborted) return void (h.state = 'gone');
						if (ok) {
							retries.answered(h.key);
							return void (h.state = 'filled');
						}
						if (h.asks >= rule.attempts) {
							retries.failed(h.key);
							return void (h.state = 'failed');
						}
						h.state = 'waiting';
						const go = await retries.wait(h.key, h.together, h.at_least, h.stop.signal);
						if (h.stop.signal.aborted) return void (h.state = 'gone');
						if (!go) return void (h.state = 'failed');
						if (h.away) {
							retries.left(h.key);
							await new Promise<void>((seen) => {
								h.seen = seen;
								h.stop.signal.addEventListener('abort', () => seen(), { once: true });
							});
							if (h.stop.signal.aborted) return void (h.state = 'gone');
						}
					}
				}

				sim.always('no hole asks more often than its tries', () => {
					const over = holes.findIndex((h) => h.asks > rule.attempts);
					return over === -1 ? null : `hole ${over} asked ${holes[over].asks} times`;
				});
				sim.finally('every hole ends filled, given up or gone', () => {
					const open = holes.findIndex((h) => h.state === 'asking' || h.state === 'waiting');
					return open === -1 ? null : `hole ${open} is still ${holes[open].state}`;
				});
				sim.finally('no timer is left behind', () =>
					sim.timers() === 0 ? null : `${sim.timers()} timers left`
				);
				const outage = fails.lastIndexOf(true) < Math.min(fails.indexOf(false), holes.length);
				sim.finally(
					'a blip, or the server down for the first asks only, fills every hole that stayed',
					() => {
						if (late > 0 || (failed > 2 && !outage)) return null;
						const unfilled = holes.findIndex((h) => h.state === 'failed');
						return unfilled === -1
							? null
							: `hole ${unfilled} was given up after ${failed} failed requests`;
					}
				);

				for (const [i, h] of holes.entries()) void sim.track(`hole ${i}`, ask(h, i));
				const seen = (h: Hole) => {
					h.away = false;
					h.seen();
				};
				await sim.play([
					...steps.map((s): SimStep => {
						if (s.kind === 'wait')
							return ['60 ms pass', () => new Promise<void>((r) => setTimeout(r, 60))] as const;
						if (s.kind === 'end')
							return [
								'the page ends',
								() => {
									for (const h of holes) h.stop.abort();
									page.close();
								}
							] as const;
						const h = holes[s.hole % holes.length];
						if (s.kind === 'away')
							return [`hole ${s.hole} is scrolled away`, () => void (h.away = true)] as const;
						if (s.kind === 'back') return [`hole ${s.hole} is seen again`, () => seen(h)] as const;
						return [
							`hole ${s.hole} leaves`,
							() => {
								h.stop.abort();
								retries.left(h.key);
							}
						] as const;
					}),
					['every hole is seen', () => holes.forEach(seen)] as const
				]);
			},
			{ runs: PRIMITIVE_RUNS }
		);
	});
});
