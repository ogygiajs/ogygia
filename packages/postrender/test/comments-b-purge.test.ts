import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { purger } from '../src/purge.ts';
import type { BackendCaps, EdgeTarget } from '../src/types.ts';

beforeEach(() => {
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date']
	});
});
afterEach(() => {
	vi.useRealTimers();
});

const target = (
	calls: string[][],
	purge: { perCall: number; inProgress?: number; latencyMs: number },
	maxFillMs: number
): EdgeTarget =>
	({
		name: 'cdn',
		caps: { maxFillMs, prefixPurge: false, purge: { perSecond: 1e9, ...purge } },
		grant: () => ({}),
		purge: async (sel: { tags: string[] }) => {
			calls.push([...sel.tags]);
		}
	}) as unknown as EdgeTarget;
const backend = { caps: { lagMs: 0 } as BackendCaps };

it('with a drain, every purge is sent a third time once the drain has passed', async () => {
	const calls: string[][] = [];
	const p = purger({ edges: [target(calls, { perCall: 10, latencyMs: 1 }, 1_000)], backend });
	await p.purge({ tags: ['t'] }, { drainMs: 5_000 });
	await vi.advanceTimersByTimeAsync(0);
	expect(calls.length).toBe(1);
	await vi.advanceTimersByTimeAsync(1_000);
	expect(calls.length).toBe(2);
	await vi.advanceTimersByTimeAsync(3_999);
	expect(calls.length).toBe(2);
	await vi.advanceTimersByTimeAsync(1);
	expect(calls.length).toBe(3);
	expect(p.stats()['cdn']?.drains).toBe(1);
});

it('a CDN that caps purges in progress is sent more only once the earlier ones are past latencyMs', async () => {
	vi.useRealTimers();
	const calls: string[][] = [];
	const p = purger({
		edges: [target(calls, { perCall: 2, inProgress: 2, latencyMs: 200 }, 1_000_000)],
		backend
	});
	await p.purge({ tags: ['og.o.a', 'og.o.b'] });
	await p.purge({ tags: ['og.o.c', 'og.o.d'] });
	await new Promise((r) => setTimeout(r, 100));
	expect(calls).toEqual([['og.o.a', 'og.o.b']]);
	await new Promise((r) => setTimeout(r, 300));
	expect(calls).toEqual([
		['og.o.a', 'og.o.b'],
		['og.o.c', 'og.o.d']
	]);
});
