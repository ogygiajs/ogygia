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

/** How V8 says a process ran out of heap, on its way down (a native stack of many kilobytes may
 *  follow it, so it is heard as stderr comes, not read from a tail: test/pool.test.ts). */
export const OUT_OF_HEAP = /heap out of memory|Reached heap limit/;

/** A worker that died running a seed: what it had run before (`runs`), how it ended, whether its
 *  stderr ever said it ran out of heap, and its stderr's tail. */
export interface Death {
	runs: number;
	code: number | null;
	signal: string | null;
	out_of_heap?: true;
	said: string;
}

/** What starts the line a worker writes as an uncaught throw ends it (`died_line`). */
const DIED = '[sim-worker-died] ';

/** The one line a worker writes to stderr as an uncaught throw ends it: the error's name and the
 *  first line of its message, paths and numbers taken out, so one cause reads the same every run.
 *  What a server logged before it (an error it handled) never names a death (test/watchdog.test.ts). */
export function died_line(error: unknown): string {
	const said = error instanceof Error ? `${error.name}: ${error.message}` : String(error as string);
	return (
		DIED +
		said
			.split('\n')[0]
			.replace(/(?:file:\/\/)?\/[^\s'"`)]+/g, '<path>')
			.replace(/\d+/g, '#')
	);
}

/** How a worker died, from its exit and the line it wrote as it died, if it wrote one; a process
 *  killed by a signal or out of heap writes none. */
function how_died(d: Omit<Death, 'runs'>): string {
	const threw = d.said.split('\n').findLast((l) => l.startsWith(DIED));
	return threw !== undefined
		? `threw ${threw.slice(DIED.length)}`
		: `exited (${d.code ?? d.signal})`;
}

/** Whether a worker died of memory: out of heap, or SIGKILL, as the kernel kills (a throw never
 *  ends a process by a signal). One rule, running a seed or between runs (test/watchdog.test.ts). */
export function memory_death(d: Pick<Death, 'signal' | 'out_of_heap'>): boolean {
	return d.out_of_heap === true || d.signal === 'SIGKILL';
}

/** What a worker's death says of the seed it was running. A worker that ran other seeds first
 *  holds their heap (each keeps its server graph), and one seed's own run may need more than the
 *  half `worker_full` leaves: a death of memory there (out of heap, or SIGKILL, as the kernel kills;
 *  a throw never ends a process by a signal) says nothing of this seed, which runs again in a fresh
 *  worker. Every other death is the seed's finding (test/watchdog.test.ts). */
export function worker_death(d: Death): { again: true } | { again: false; detail: string } {
	if (d.runs > 0 && memory_death(d)) return { again: true };
	const how = d.out_of_heap ? 'ran out of heap running this seed alone' : how_died(d);
	return { again: false, detail: `its worker ${how}; ${LAST_SAID}\n${d.said}` };
}

/** A worker that died between runs: a finding of its own, named as a death during a run is, with
 *  the seeds it ran (test/watchdog.test.ts). */
export function idle_death(d: Omit<Death, 'runs'> & { seeds: readonly number[] }): string {
	const how = d.out_of_heap ? 'ran out of heap' : how_died(d);
	return dedent`
		its worker ${how} between runs; ${LAST_SAID}
		${d.said}
		the seeds it ran: ${d.seeds.join(', ')}
	`;
}

/** Workers a batch may lose to memory (`memory_death`: a seed rerun, or a worker dead between
 *  runs) before the deaths are a finding: one or two are a heavy seed meeting a full worker; more
 *  means the heap rule lets workers fill up, or a server leaks fast enough to kill workers within a
 *  batch, which reruns alone would turn green. A slower leak shows as the batch's `retired` count. */
export const MEMORY_DEATHS_ALLOWED = 3;

/** The finding a batch's memory deaths make past `MEMORY_DEATHS_ALLOWED`: `reruns`, the seeds rerun
 *  in fresh workers, and `idle`, the last seed of each worker that died between runs. One signature
 *  whatever the counts (test/watchdog.test.ts). */
export function memory_finding(
	reruns: readonly number[],
	idle: readonly number[]
): { seed: number; oracle: string; detail: string } | null {
	const deaths = reruns.length + idle.length;
	if (deaths <= MEMORY_DEATHS_ALLOWED) return null;
	return {
		seed: reruns[0] ?? idle[0],
		oracle: 'heap',
		detail: dedent`
			workers ran out of memory ${deaths} times in one batch: ${reruns.length} seeds rerun in fresh workers, ${idle.length} workers between runs
			the heap rule let workers fill up: a server that leaks memory, or seeds that need more than half the heap
			seeds rerun: ${reruns.join(', ')}
			last seeds of the workers that died between runs: ${idle.join(', ')}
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
