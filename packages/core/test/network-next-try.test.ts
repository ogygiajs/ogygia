// runtime/network.ts `next_try`: the one rule a hole's fetch and an island's code follow after a
// failed download (#891, #2271).
import { afterEach, expect, it } from 'vitest';
import { GIVE_UP, next_try, WAIT_ONLINE } from '../src/runtime/network.ts';
import { region_fetch } from '../src/policies.ts';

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

it('online, a failed download tries again after its backoff until its tries run out', () => {
	set_online(true);
	expect(next_try(true, 1, region_fetch)).toBe(500);
	expect(next_try(true, 2, region_fetch)).toBe(1000);
	expect(next_try(true, 3, region_fetch)).toBe(GIVE_UP);
});

it('offline, a failure of the network waits for the network, however many tries it spent', () => {
	set_online(false);
	expect(next_try(true, 1, region_fetch)).toBe(WAIT_ONLINE);
	expect(next_try(true, 3, region_fetch)).toBe(WAIT_ONLINE);
});

it('offline, a failure that is not the network’s spends its tries as online', () => {
	set_online(false);
	expect(next_try(false, 1, region_fetch)).toBe(500);
	expect(next_try(false, 3, region_fetch)).toBe(GIVE_UP);
});
