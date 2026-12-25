import { afterEach, expect, it, vi } from 'vitest';
import { memory_backend } from '../src/server/vary-memory.ts';

afterEach(() => {
	vi.useRealTimers();
});

it('the memory backend keeps time on the clock the process has when it is asked, not when it was made', async () => {
	const backend = memory_backend<string>();
	// a clock set after the backend was made (a test's fake timers): its entries' times are on it
	vi.useFakeTimers({ now: 1_000 });
	const entry = {
		kind: 'leaf' as const,
		varies: [],
		value: 'A',
		build: 'b1',
		host: '',
		read: 1_000,
		written: 1_000,
		expires: 61_000
	};
	expect(await backend.put('k', entry, { ttl: 60_000, id: 'r', tags: [] })).toBe(true);
	expect(await backend.get('k')).toEqual(entry);
});
