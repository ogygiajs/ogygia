// runtime/network.ts `next_try`: the one rule a hole's fetch and an island's code follow after a
// failed download (#891, #2271).
import { afterEach, expect, it } from 'vitest';
import { policy } from '@ogygia/machine';
import { download_next, GIVE_UP, next_try, WAIT_ONLINE } from '../src/runtime/network.ts';
import { region_fetch } from '../src/policies.ts';
import { OgygiaError } from '../src/messages/core.ts';

let online = true;
const nav = globalThis.navigator;
afterEach(() => {
	Object.defineProperty(globalThis, 'navigator', { configurable: true, value: nav });
});
function set_online(on: boolean): void {
	online = on;
	Object.defineProperty(globalThis, 'navigator', {
		configurable: true,
		value: {
			get onLine() {
				return online;
			}
		}
	});
}

const exact = policy({ attempts: 3, backoff: [500, 1000], jitter: 0, deadline: Infinity });

it('online, a failed download tries again after its backoff until its tries run out', () => {
	set_online(true);
	expect(next_try(true, 1, exact)).toBe(500);
	expect(next_try(true, 2, exact)).toBe(1000);
	expect(next_try(true, 3, exact)).toBe(GIVE_UP);
});

it('offline, a failure of the network waits for the network, however many tries it spent', () => {
	set_online(false);
	expect(next_try(true, 1, region_fetch)).toBe(WAIT_ONLINE);
	expect(next_try(true, 3, region_fetch)).toBe(WAIT_ONLINE);
});

it('offline, a failure that is not the network’s spends its tries as online', () => {
	set_online(false);
	expect(next_try(false, 1, exact)).toBe(500);
	expect(next_try(false, 3, exact)).toBe(GIVE_UP);
});

it('a download the loader refused (its URL on no code origin) is a refusal, never a module that threw as it ran (#2326)', async () => {
	set_online(true);
	const refused = new OgygiaError('island_code_refused', {
		url: 'https://elsewhere.example.com/a.js',
		entry: 'src/lib/stamp.ts'
	});
	expect(await download_next(refused, 1, region_fetch)).toEqual({
		verdict: 'refused',
		next: GIVE_UP
	});
});

it('a module whose code threw as it ran is said so, and given up at once (#2326)', async () => {
	set_online(true);
	expect(await download_next(new RangeError('the module threw'), 1, region_fetch)).toEqual({
		verdict: 'threw',
		next: GIVE_UP
	});
});
