// A run is hung when its loop stops, never only because it is slow.
import { describe, expect, it } from 'vitest';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import {
	died_line,
	idle_death,
	LAST_SAID,
	MEMORY_DEATHS_ALLOWED,
	memory_death,
	memory_finding,
	Watchdog,
	worker_death,
	worker_full
} from '../src/watchdog.ts';

const OOM = `<--- Last few GCs --->
FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory`;

/** A server's log: an error it answered with a 500, handled, not what any worker died of. */
const HANDLED = '[500] GET /error-kit/boom\nError: upstream exploded';

/** A server's log, then the line a worker writes as an uncaught throw ends it. */
const THREW = `${HANDLED}\n${died_line(new TypeError('boom is not a function'))}\n`;

describe('a worker that dies running a seed', () => {
	it('runs the seed again in a fresh worker when it ran out of memory after other runs: out of heap, or killed by SIGKILL as the kernel kills, whatever errors the server logged and handled before (seed 1000024075, about 900 MB at its height, met a worker at 713 MB of a 1.7 GB heap, and the earlier runs’ heap was filed as its crash: #2195, #2242, #2245, #2248)', () => {
		expect(
			worker_death({ runs: 15, code: null, signal: 'SIGABRT', out_of_heap: true, said: OOM })
		).toEqual({
			again: true
		});
		expect(worker_death({ runs: 3, code: null, signal: 'SIGKILL', said: '[404] GET /x' })).toEqual({
			again: true
		});
		expect(worker_death({ runs: 5, code: null, signal: 'SIGKILL', said: HANDLED })).toEqual({
			again: true
		});
	});

	it("is the seed's finding when a worker that ran other seeds dies of an error, not of memory (a throw from a timer an earlier world left is still a bug, never hidden by a rerun), named by the line the worker wrote as it died, never by what a server logged", () => {
		expect(worker_death({ runs: 4, code: 1, signal: null, said: THREW })).toEqual({
			again: false,
			detail: `its worker threw TypeError: boom is not a function; ${LAST_SAID}\n${THREW}`
		});
		expect(worker_death({ runs: 1, code: 1, signal: null, said: HANDLED })).toEqual({
			again: false,
			detail: `its worker exited (1); ${LAST_SAID}\n${HANDLED}`
		});
		expect(worker_death({ runs: 2, code: null, signal: 'SIGABRT', said: HANDLED })).toEqual({
			again: false,
			detail: `its worker exited (SIGABRT); ${LAST_SAID}\n${HANDLED}`
		});
	});

	it('writes one marked line as an uncaught throw ends it: the error’s name and the first line of its message, its paths and numbers taken out', () => {
		expect(died_line(new TypeError('boom is not a function\n    more'))).toBe(
			'[sim-worker-died] TypeError: boom is not a function'
		);
		expect(
			died_line(new Error("ENOENT: no such file, open '/opt/app/.svelte-kit/sim/12-3-v1/x.js'"))
		).toBe("[sim-worker-died] Error: ENOENT: no such file, open '<path>'");
		expect(died_line('a string thrown 42 times')).toBe('[sim-worker-died] a string thrown # times');
	});

	it("is the seed's finding when its worker had run nothing before it, said by how it died", () => {
		expect(
			worker_death({ runs: 0, code: null, signal: 'SIGABRT', out_of_heap: true, said: OOM })
		).toEqual({
			again: false,
			detail: `its worker ran out of heap running this seed alone; ${LAST_SAID}\n${OOM}`
		});
		expect(worker_death({ runs: 0, code: 7, signal: null, said: 'bye' })).toEqual({
			again: false,
			detail: `its worker exited (7); ${LAST_SAID}\nbye`
		});
		expect(worker_death({ runs: 0, code: null, signal: 'SIGKILL', said: '' })).toEqual({
			again: false,
			detail: `its worker exited (SIGKILL); ${LAST_SAID}\n`
		});
	});
});

describe('a worker that dies between runs', () => {
	it('is a finding, named as a death during a run is, with the seeds it ran', () => {
		expect(idle_death({ code: 1, signal: null, said: THREW, seeds: [3, 9] })).toBe(dedent`
			its worker threw TypeError: boom is not a function between runs; ${LAST_SAID}
			${THREW}
			the seeds it ran: 3, 9
		`);
		expect(idle_death({ code: null, signal: 'SIGKILL', said: HANDLED, seeds: [4] })).toBe(dedent`
			its worker exited (SIGKILL) between runs; ${LAST_SAID}
			${HANDLED}
			the seeds it ran: 4
		`);
	});
});

describe('workers that die of memory', () => {
	it(`are a finding of their own past ${MEMORY_DEATHS_ALLOWED} in a batch, a rerun or a death between runs alike: a leak big enough to kill workers within a batch goes red`, () => {
		expect(memory_finding([], [])).toBeNull();
		expect(memory_finding([5, 6], [9].slice(0, MEMORY_DEATHS_ALLOWED - 2))).toBeNull();
		const reruns = Array.from({ length: MEMORY_DEATHS_ALLOWED - 1 }, (_, i) => 5 + i);
		expect(memory_finding(reruns, [40, 41])).toEqual({
			seed: 5,
			oracle: 'heap',
			detail: dedent`
				workers ran out of memory ${reruns.length + 2} times in one batch: ${reruns.length} seeds rerun in fresh workers, 2 workers between runs
				the heap rule let workers fill up: a server that leaks memory, or seeds that need more than half the heap
				seeds rerun: ${reruns.join(', ')}
				last seeds of the workers that died between runs: 40, 41
			`
		});
		expect(memory_finding([], [1, 2, 3, 4])?.seed).toBe(1);
	});

	it('are told apart by the same rule while running a seed and between runs: out of heap, or SIGKILL', () => {
		expect(memory_death({ signal: 'SIGKILL' })).toBe(true);
		expect(memory_death({ signal: 'SIGABRT', out_of_heap: true })).toBe(true);
		expect(memory_death({ signal: 'SIGABRT' })).toBe(false);
		expect(memory_death({ signal: null })).toBe(false);
	});
});

describe('a worker retires by its heap, not by a count of runs', () => {
	it('retires a worker whose heap is half full after only 9 runs (issues #2169 to #2187: on a 3.8 GB server the heap limit is 1.7 GB, each run keeps its server graph, and workers ran out of memory after 9 to 24 of the 25 runs they were allowed)', () => {
		const limit = 1700 * 2 ** 20;
		expect(worker_full({ used: 9 * 95 * 2 ** 20, limit })).toBe(true);
	});

	it('keeps a worker on a large heap well past 25 runs (a 4 GB heap holds 25 graphs of 80 MB with room left)', () => {
		const limit = 4096 * 2 ** 20;
		expect(worker_full({ used: 25 * 80 * 2 ** 20, limit })).toBe(false);
	});
});

describe('the watchdog', () => {
	it('never calls a slow run hung while its loop still runs tasks (run 43495274517: /bench-cms pages took over 60 s of real time on a loaded runner, so one twin of a seed was hung and the other was not, and each read as a replay leak)', () => {
		const dog = new Watchdog(60_000, 0);
		for (let t = 0, ran = 0; t <= 600_000; t += 1000, ran += 3)
			expect(dog.hung(ran, t)).toBe(false);
	});

	it('calls a run hung once its loop has run no task for the quiet time', () => {
		const dog = new Watchdog(60_000, 0);
		expect(dog.hung(10, 1000)).toBe(false);
		expect(dog.hung(10, 60_999)).toBe(false);
		expect(dog.hung(10, 61_000)).toBe(true);
	});

	it('calls a run hung that never ran a task (its world never came up)', () => {
		const dog = new Watchdog(60_000, 0);
		expect(dog.hung(-1, 30_000)).toBe(false);
		expect(dog.hung(-1, 60_000)).toBe(true);
	});
});
