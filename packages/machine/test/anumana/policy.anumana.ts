/**
 * Policy (was internal/formal/designs/Policy.tla) on the real `under_policy()`: four tries of a
 * fetch that may fail, waits of 0 then 2 ms, a deadline of 7 ms, and the caller's signal, in every
 * order.
 */
import { any, call, defineModel, defineSpec, end, fails, now, race, sleep } from 'anumana';
import { policy, under_policy } from '../../src/policy.ts';
import { STALE } from '../../src/stale.ts';

const DEADLINE = 7;
/** Two shapes: the tries run out before the deadline, or a wait would cross it. */
const SHAPES = {
	short: { attempts: 3, waits: [0, 2] },
	long: { attempts: 4, waits: [0, 4] }
} as const;
type Shape = keyof typeof SHAPES;

/** The tries of one run: what the code runs under the policy. */
class Tries {
	readonly #policy;

	constructor(shape: Shape) {
		const { attempts, waits } = SHAPES[shape];
		this.#policy = policy({ attempts, backoff: waits, jitter: 0, deadline: DEADLINE });
	}

	run(signal: AbortSignal): Promise<string | typeof STALE> {
		return under_policy(
			this.#policy,
			async (sig) =>
				(await fetch('http://localhost/try', { signal: sig })).json() as Promise<string>,
			signal
		);
	}
}

/** The wait after try `n` failed. */
function wait_after(shape: Shape, n: number): number {
	const waits = SHAPES[shape].waits;
	return waits[Math.min(n, waits.length) - 1]!;
}

const OUT_OF_TIME = { name: 'TimeoutError' };

/** What `under_policy()` promises: the try's answer, the last error once the tries run out, a
 *  TimeoutError once out of time, STALE once the caller left. */
export const PolicySpec = defineSpec({
	of: Tries,
	settings: { shape: ['short', 'long'] },
	state: (settings) => ({ runs: 0, shape: settings.shape as Shape }),
	outside: { fetch: { resolves: ['ok'] } },
	actions: {
		*run(s, _signal: AbortSignal) {
			s.runs++;
			const started = now();
			const r = yield* race(
				{
					tries: function* () {
						for (let n = 1; ; n++) {
							const got = yield* call<string>('fetch', 'GET /try');
							if (typeof got === 'string') return got;
							if (n >= SHAPES[s.shape].attempts) return fails(any);
							const wait = wait_after(s.shape, n);
							if (now() - started + wait >= DEADLINE) return fails(OUT_OF_TIME);
							if (wait > 0) yield sleep(wait, 'between tries');
						}
					},
					late: sleep(DEADLINE, 'deadline')
				},
				'trying'
			);
			if ('late' in r) return fails(OUT_OF_TIME);
			return r.tries;
		}
	},
	world: {
		'signal.aborts'(_s, c) {
			end(c, STALE);
		}
	}
});

export default defineModel({
	spec: PolicySpec,
	create: (_ctx, settings) => new Tries(settings.shape as Shape),
	faults: { net: ['fails'], most: 4 },
	random: { values: [0] },
	limits: { steps: 10, each: { run: 1 } }
});
