// A state that ends on its own (`after`): the step it takes when its time is up, and everything
// that must cancel or restart that time. Fake timers make every edge exact.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRun, observe, STALE } from '../src/index.ts';
import { runDefinition } from '../src/testing.ts';

const hole = runDefinition<{
	idle: {};
	fetching: { attempt: number };
	failed: { error: string; attempt: number };
	answered: {};
	gone: {};
}>()({
	name: 'hole',
	initial: 'idle',
	steps: {
		idle: ['fetching', 'gone'],
		fetching: ['answered', 'failed', 'fetching'],
		failed: ['fetching', 'gone'],
		answered: ['fetching'],
		gone: []
	},
	after: {
		fetching: {
			ms: 10_000,
			to: 'failed',
			data: (s) => ({ error: 'timed out', attempt: s.attempt })
		},
		failed: {
			ms: (s) => 500 * s.attempt,
			to: 'fetching',
			data: (s) => ({ attempt: s.attempt + 1 })
		}
	}
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('after: a state that ends on its own', () => {
	it('still in the state when its time is up: the machine takes the step, with its data', async () => {
		const m = createRun(hole);
		m.$go('fetching', { attempt: 1 });
		await vi.advanceTimersByTimeAsync(9_999);
		expect(m.now.kind).toBe('fetching');
		await vi.advanceTimersByTimeAsync(1);
		expect(m.now).toEqual({ kind: 'failed', error: 'timed out', attempt: 1 });
	});

	it('a time made from the state’s value: the retry waits longer each attempt', async () => {
		const m = createRun(hole);
		m.$go('fetching', { attempt: 3 });
		await vi.advanceTimersByTimeAsync(10_000); // fetching → failed (attempt 3)
		expect(m.now.kind).toBe('failed');
		await vi.advanceTimersByTimeAsync(1_499);
		expect(m.now.kind).toBe('failed');
		await vi.advanceTimersByTimeAsync(1); // 500 × 3
		expect(m.now).toEqual({ kind: 'fetching', attempt: 4 });
	});

	it('a move out first cancels it: no late step, no timer left', async () => {
		const m = createRun(hole);
		m.$go('fetching', { attempt: 1 });
		await vi.advanceTimersByTimeAsync(5_000);
		m.$move('fetching', 'answered');
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(20_000);
		expect(m.now.kind).toBe('answered');
	});

	it('coming back starts the time again (the old visit’s time never fires)', async () => {
		const m = createRun(hole);
		m.$go('fetching', { attempt: 1 });
		await vi.advanceTimersByTimeAsync(8_000);
		m.$go('answered');
		m.$go('fetching', { attempt: 2 }); // a new visit: a full 10 s from now
		await vi.advanceTimersByTimeAsync(8_000);
		expect(m.now.kind).toBe('fetching');
		await vi.advanceTimersByTimeAsync(2_000);
		expect(m.now).toEqual({ kind: 'failed', error: 'timed out', attempt: 2 });
	});

	it('a step to itself is a new visit too', async () => {
		const m = createRun(hole);
		m.$go('fetching', { attempt: 1 });
		await vi.advanceTimersByTimeAsync(9_000);
		m.$go('fetching', { attempt: 2 });
		await vi.advanceTimersByTimeAsync(9_000);
		expect(m.now.kind).toBe('fetching');
		expect(vi.getTimerCount()).toBe(1);
	});

	it('stop() cancels it', async () => {
		const m = createRun(hole);
		m.$go('fetching', { attempt: 1 });
		m.stop();
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(20_000);
		expect(m.now.kind).toBe('fetching');
	});

	it('a state with no `after` costs no timer', () => {
		const m = createRun(hole);
		m.$go('gone');
		expect(vi.getTimerCount()).toBe(0);
	});

	it('the timed step is a move like any other: tasks end, cleanups run, waits and observers hear it', async () => {
		const m = createRun(hole);
		m.$go('fetching', { attempt: 1 });
		const task = m.visit().task(() => new Promise(() => {}));
		const cleanup = vi.fn();
		m.visit().defer(cleanup);
		const failed = m.$wait('failed');
		const heard: string[] = [];
		const off = observe(
			(name, from, to) => name === 'hole' && heard.push(`${from.kind}>${to?.kind}`)
		);
		await vi.advanceTimersByTimeAsync(10_000);
		off();
		expect(await task).toBe(STALE);
		expect(cleanup).toHaveBeenCalledOnce();
		expect(await failed).toEqual({ kind: 'failed', error: 'timed out', attempt: 1 });
		expect(heard).toEqual(['fetching>failed']);
	});

	it('an initial state with a timeout starts its time when the machine is made', async () => {
		const pending = runDefinition<{ waiting: {}; expired: {} }>()({
			name: 'pending',
			initial: 'waiting',
			steps: { waiting: ['expired'], expired: [] },
			after: { waiting: { ms: 100, to: 'expired' } }
		});
		const m = createRun(pending);
		await vi.advanceTimersByTimeAsync(100);
		expect(m.now.kind).toBe('expired');
	});

	it('a timed step that fails (its data throws) is reported; the machine stays where it is', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const flaky = runDefinition<{ a: {}; b: { n: number } }>()({
			name: 'flaky',
			initial: 'a',
			steps: { a: ['b'], b: [] },
			after: {
				a: {
					ms: 10,
					to: 'b',
					data: () => {
						throw new Error('no data');
					}
				}
			}
		});
		const m = createRun(flaky);
		await vi.advanceTimersByTimeAsync(10);
		expect(m.now.kind).toBe('a');
		expect(error).toHaveBeenCalledOnce();
		// this visit has no timeout left: it does not try again, and a move by hand still works
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(error).toHaveBeenCalledOnce();
		expect(m.$go('b', { n: 1 })).toBe(true);
	});

	it('a cleanup that throws during the timed step is reported, and the step is still taken', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const m = createRun(hole);
		m.$go('fetching', { attempt: 1 });
		m.visit().defer(() => {
			throw new Error('cleanup');
		});
		await vi.advanceTimersByTimeAsync(10_000);
		expect(m.now.kind).toBe('failed');
		expect(error).toHaveBeenCalledOnce();
	});

	it('an observer that moves the machine during the timed step leaves no stray timer', async () => {
		const m = createRun(hole);
		const off = observe((_, __, to) => {
			if (to?.kind === 'failed') m.$go('gone');
		});
		m.$go('fetching', { attempt: 1 });
		await vi.advanceTimersByTimeAsync(10_000);
		off();
		expect(m.now.kind).toBe('gone');
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe('after: refused definitions', () => {
	it('a target that is not one of the state’s steps', () => {
		expect(() =>
			runDefinition<{ a: {}; b: {}; c: {} }>()({
				name: 'bad',
				initial: 'a',
				steps: { a: ['b'], b: ['c'], c: [] },
				after: { a: { ms: 1, to: 'c' as 'b' } }
			})
		).toThrow(/machine_bad_timeout/);
	});

	it('a time that is not a time, or longer than a timer can hold (2^31 - 1 ms, ~24.8 days)', () => {
		// (a longer one is clamped to 1 ms by Node and browsers: the state would end at once)
		for (const ms of [-1, Number.NaN, Infinity, '10' as unknown as number, 2 ** 31, 30 * 864e5])
			expect(() =>
				runDefinition<{ a: {}; b: {} }>()({
					name: 'bad',
					initial: 'a',
					steps: { a: ['b'], b: [] },
					after: { a: { ms, to: 'b' } }
				})
			).toThrow(/machine_bad_timeout/);
	});

	it('the longest time a timer holds is accepted', () => {
		expect(() =>
			runDefinition<{ a: {}; b: {} }>()({
				name: 'ok',
				initial: 'a',
				steps: { a: ['b'], b: [] },
				after: { a: { ms: 2 ** 31 - 1, to: 'b' } }
			})
		).not.toThrow();
	});

	it('a time made from the state that throws: reported, and the state does not end at once', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const timed = runDefinition<{ a: {}; b: {} }>()({
			name: 'throwing time',
			initial: 'a',
			steps: { a: ['b'], b: [] },
			after: {
				a: {
					ms: () => {
						throw new Error('no time');
					},
					to: 'b'
				}
			}
		});
		const m = createRun(timed);
		expect(error).toHaveBeenCalledOnce();
		expect(String(error.mock.calls[0]?.[0])).toContain('machine_timeout_failed');
		expect(vi.getTimerCount()).toBe(0);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(m.now.kind).toBe('a');
		expect(m.$go('b')).toBe(true);
	});

	it('a time made from the state that is not a time: reported, and the state does not end at once', async () => {
		vi.useFakeTimers();
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		for (const bad of [Number.NaN, -5, 2 ** 31, Infinity]) {
			const timed = runDefinition<{ a: {}; b: {} }>()({
				name: 'computed',
				initial: 'a',
				steps: { a: ['b'], b: [] },
				after: { a: { ms: () => bad, to: 'b' } }
			});
			const m = createRun(timed);
			await vi.advanceTimersByTimeAsync(5);
			expect(m.now.kind).toBe('a'); // not stepped 1 ms in
			m.stop();
		}
		expect(error).toHaveBeenCalledTimes(4);
	});

	it('a state that is not a state', () => {
		expect(() =>
			runDefinition<{ a: {}; b: {} }>()({
				name: 'bad',
				initial: 'a',
				steps: { a: ['b'], b: [] },
				after: { nope: { ms: 1, to: 'b' } } as never
			})
		).toThrow(/machine_unknown_state/);
	});
});
