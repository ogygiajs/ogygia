// A batch's worker processes run with the batch's own options (src/cli.ts).
import { describe, expect, it } from 'vitest';
import { worker_args, worker_spent } from '../src/cli.ts';

const MB = 1024 * 1024;

describe('a worker of the pool', () => {
	// the pool passed its workers a list of the options it knew of, and `--paths`, `--name` and
	// `--peers` were not on it: a batch's workers never went to the pages it named (a programmatic
	// router's), and a federated batch ran its app alone
	it('gets every option of the batch', () => {
		const batch = ['--paths', '/a,/b', '--app', 'apps/x', '--calm', '--name', 'shell'];
		const args = worker_args(batch);
		expect(args[0]).toBe('--worker');
		expect(args.slice(1)).toEqual(batch);
	});

	// a worker was replaced after 25 runs, a count sized for a big machine: on a 3.7 GB box its heap
	// limit is about 1.7 GB, each world's server graph stays loaded (about 180 MB a run), and the
	// worker ran out of heap after 9 to 24 runs, reported as the seed's crash (#2169, #2170, #2171)
	it('is replaced while its heap still has room for its biggest run, not after a fixed count', () => {
		const limit = 1750 * MB;
		const grew = 180 * MB;
		expect(worker_spent({ used: 8 * grew, limit, grew })).toBe(true);
		expect(worker_spent({ used: 4 * grew, limit, grew })).toBe(false);
	});

	it('lives as long as its heap allows on a big machine', () => {
		expect(worker_spent({ used: 40 * 30 * MB, limit: 4096 * MB, grew: 30 * MB })).toBe(false);
	});
});
