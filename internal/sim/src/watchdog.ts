/**
 * THE WATCHDOG'S JUDGEMENT: a run is hung once its loop has run no task for `quiet_ms` of real
 * time (a wait nobody will ever end: the simulator's, or the app's). A run that is slow but still
 * running tasks is never hung: how fast the host is would then decide a seed's result, and the two
 * runs of one seed would differ (test/watchdog.test.ts).
 */
import { dedent } from '../../../packages/core/src/contract/dedent.ts';

/** A worker's heap after a run: bytes in use and the most it may hold. */
export type Heap = { used: number; limit: number };

/** Whether a worker should retire after its run: each run keeps its server graph (a loaded graph
 *  is never freed), so a worker past half its heap may not fit the next one. The heap's limit, not
 *  a count of runs, says when: it follows the host's memory (test/watchdog.test.ts). */
export function worker_full(heap: Heap): boolean {
	return heap.used > heap.limit / 2;
}

/** Where a dead worker's finding stops saying how it died and starts quoting its stderr's tail:
 *  context, which ci.ts's signature leaves out. */
export const LAST_SAID = 'it last said:';

/** How V8 says a process ran out of heap, on its way down. */
const OUT_OF_HEAP = /heap out of memory|Reached heap limit/;

/** A worker that died running a seed: what it had run before (`runs`), how it ended, its stderr's
 *  tail. */
export interface Death {
	runs: number;
	code: number | null;
	signal: string | null;
	said: string;
}

/** A line of stderr that names an error a process died of (`TypeError: …`, `FATAL ERROR: …`). */
const ERROR_LINE = /^(?:Uncaught\s+)?(?:[A-Z][A-Za-z]*)?(?:Error|Exception)\b|^FATAL ERROR\b/;

/** The error a process died of: the last error line of its stderr's tail (an error a server
 *  logged and handled comes before it), or undefined when it said none. */
export function death_cause(said: string): string | undefined {
	return said
		.split('\n')
		.map((l) => l.trim())
		.findLast((l) => ERROR_LINE.test(l));
}

/** What a worker's death says of the seed it was running. A worker that ran other seeds first
 *  holds their heap (each keeps its server graph), and one seed's own run may need more than the
 *  half `worker_full` leaves: a death of memory there (out of heap, or a signal with no error of
 *  its own, as the kernel kills) says nothing of this seed, which runs again in a fresh worker.
 *  Every other death is the seed's finding, named by the error it died of (test/watchdog.test.ts). */
export function worker_death(d: Death): { again: true } | { again: false; detail: string } {
	const out_of_heap = OUT_OF_HEAP.test(d.said);
	const cause = death_cause(d.said);
	if (d.runs > 0 && (out_of_heap || (d.signal !== null && cause === undefined)))
		return { again: true };
	const how = out_of_heap
		? 'ran out of heap running this seed alone'
		: `exited (${d.code ?? d.signal})${cause === undefined ? '' : `: ${cause}`}`;
	return { again: false, detail: `its worker ${how}; ${LAST_SAID}\n${d.said}` };
}

/** Seeds a batch may run again in fresh workers before the reruns are a finding: one or two are a
 *  heavy seed meeting a full worker; more means the heap rule lets workers fill up, or a server
 *  leaks memory, which reruns alone would turn green. */
export const RERUNS_ALLOWED = 3;

/** The finding a batch's reruns make (`seeds`, in the order rerun), past `RERUNS_ALLOWED`: one
 *  signature whatever the count (test/watchdog.test.ts). */
export function reruns_finding(
	seeds: readonly number[]
): { seed: number; oracle: string; detail: string } | null {
	if (seeds.length <= RERUNS_ALLOWED) return null;
	return {
		seed: seeds[0],
		oracle: 'heap',
		detail: dedent`
			workers ran out of heap ${seeds.length} times in one batch; each seed passed in a fresh worker
			the heap rule let workers fill up: a server that leaks memory, or seeds that need more than half the heap
			seeds: ${seeds.join(', ')}
		`
	};
}

export class Watchdog {
	readonly #quiet_ms: number;
	/** Tasks the loop had run when last asked (-1: no world, no loop yet). */
	#seen = -1;
	#since: number;

	constructor(quiet_ms: number, now: number) {
		this.#quiet_ms = quiet_ms;
		this.#since = now;
	}

	/** Whether the run is hung at real time `now` (ms), its loop having run `ran` tasks so far
	 *  (-1 before its world has a loop). */
	hung(ran: number, now: number): boolean {
		if (ran !== this.#seen) {
			this.#seen = ran;
			this.#since = now;
		}
		return now - this.#since >= this.#quiet_ms;
	}
}
