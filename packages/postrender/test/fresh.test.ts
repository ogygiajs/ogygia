import { describe, expect, it } from 'vitest';
import { grant_life } from '../src/fresh.ts';

const READ = 1_000_000;

describe('a granted life', () => {
	it('never runs past changesAt: its windows follow one another, so each is capped by what the earlier ones leave', () => {
		const fresh = { ttl: 30, swr: 20, sie: 30 };
		const until = READ + 60_000;
		for (const now of [READ, READ + 10_000, READ + 30_000, READ + 45_000]) {
			const put = grant_life('cache-control', 'marked', fresh, READ, until, now).life;
			expect(put.ttl + put.swr + put.sie, `aging from the put at +${now - READ} ms`).toBe(
				(until - now) / 1000
			);
			const read = grant_life('function', 'marked', fresh, READ, until, now).life;
			expect(read.ttl + read.swr + read.sie, 'aging from read').toBe((until - READ) / 1000);
		}
	});
	it('to an edge whose refreshes are unmarked keeps its stale-if-error to the same end: the swr it is not granted is stale-if-error', () => {
		const fresh = { ttl: 30, swr: 20, sie: 30 };
		expect(grant_life('cache-control', 'unmarked', fresh, READ, Infinity, READ).life).toEqual({
			ttl: 30,
			swr: 0,
			sie: 50
		});
		expect(grant_life('function', 'none', fresh, READ, Infinity, READ).life).toEqual({
			ttl: 30,
			swr: 0,
			sie: 50
		});
	});
	it('to an edge that ages from read is the whole life whenever it is granted: it ages the copy itself', () => {
		const fresh = { ttl: 30, swr: 20, sie: 30 };
		expect(grant_life('function', 'marked', fresh, READ, Infinity, READ + 10_000)).toEqual({
			aging: 'read',
			life: fresh,
			read: READ
		});
	});
	it('is the whole remaining life when changesAt is far', () => {
		const fresh = { ttl: 30, swr: 20, sie: 30 };
		expect(
			grant_life('cache-control', 'marked', fresh, READ, Infinity, READ + 40_000).life
		).toEqual({
			ttl: 0,
			swr: 10,
			sie: 30
		});
		expect(grant_life('function', 'marked', fresh, READ, Infinity, READ).life).toEqual(fresh);
	});
});
