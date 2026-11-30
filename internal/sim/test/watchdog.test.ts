// A run is hung when its loop stops, never only because it is slow.
import { describe, expect, it } from 'vitest';
import { LAST_SAID, Watchdog, worker_death, worker_full } from '../src/watchdog.ts';

const OOM = `<--- Last few GCs --->
FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory`;

describe('a worker that dies running a seed', () => {
	// a worker at 713 MB, under half of a 1.7 GB heap, got seed 1000024075, whose own run holds
	// about 900 MB at its height (a large CMS page open in two tabs): the worker ran out of heap,
	// and the earlier runs' heap was filed as that seed's crash (#2195, #2242, #2245, #2248)
	it('runs the seed again in a fresh worker when it had run other seeds first', () => {
		expect(worker_death({ runs: 15, code: null, signal: 'SIGABRT', said: OOM })).toEqual({
			again: true
		});
		expect(worker_death({ runs: 1, code: 1, signal: null, said: '' })).toEqual({ again: true });
	});

	it("is the seed's finding when the seed was its first run, said by how it died", () => {
		const oom = worker_death({ runs: 0, code: null, signal: 'SIGABRT', said: OOM });
		expect(oom).toEqual({
			again: false,
			detail: `its worker ran out of heap with no run before this one; ${LAST_SAID}\n${OOM}`
		});
		const exited = worker_death({ runs: 0, code: 7, signal: null, said: 'bye' });
		expect(exited).toEqual({
			again: false,
			detail: `its worker exited (7) with no run before this one; ${LAST_SAID}\nbye`
		});
		const killed = worker_death({ runs: 0, code: null, signal: 'SIGKILL', said: '' });
		expect(killed).toEqual({
			again: false,
			detail: `its worker exited (SIGKILL) with no run before this one; ${LAST_SAID}\n`
		});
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
