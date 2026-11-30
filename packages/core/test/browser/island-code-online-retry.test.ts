// An island's code whose download fails while the browser says it is online tries again, as a
// hole's fetch does (#2271). Wi-Fi comes back and `online` fires; a moment later the island's file,
// asked for on the socket that died, fails too (Chromium's network-changed error). The wake read
// that as a failure for good, and the region stayed asleep until a reload.
//
// The downloads fail for real, at the network (the `drop_downloads` command: Playwright's
// `route.abort`).
import { afterEach, beforeEach, expect, inject } from 'vitest';
import { commands } from 'vitest/browser';
import { observe } from '@ogygia/machine';
import { it_with_network_routes } from './_browsers.ts';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const FILE = '/fixtures/online-retry-island.ts';
const ENTRY = `/test/browser${FILE}`;
const HYDRATED = 'ogygia-region[data-hydrated]';
/** The dev runtime's guard against reloading a tab twice in a row (runtime/stale-deps.ts): set, an
 *  island that fails to load stays failed here instead of reloading the test's frame. */
const DEV_RELOADED_AT = 'ogygia:dev:dep-reload';

let online = true;
beforeEach(() => {
	document.body.innerHTML = '';
	sessionStorage.setItem(DEV_RELOADED_AT, String(Date.now()));
	online = true;
	Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
});
afterEach(async () => {
	delete (navigator as unknown as Record<string, unknown>).onLine;
	document.body.innerHTML = '';
	await commands.keep_downloads(FILE);
});

it_with_network_routes(
	'an island whose code fails to download just after the browser is back online still wakes',
	async () => {
		const moves: string[] = [];
		const stop = observe((name, from, to) => {
			if (name === 'wake' && to) moves.push(`${from.kind} -> ${to.kind}`);
		});
		try {
			// offline: its load and the load's fresh-URL retry both drop. Back online: the two loads of
			// its next wake drop too (the socket that died), and the ones after get through.
			await commands.drop_downloads(FILE, 4);
			online = false;
			document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
			document.querySelector('ogygia-region')!.setAttribute('entry', ENTRY);
			bootDev();
			await expect
				.poll(() => moves.includes('waking -> offline'), {
					timeout: 10_000,
					message: 'its failed download waits for the network'
				})
				.toBe(true);
			online = true;
			window.dispatchEvent(new Event('online'));
			await expect
				.poll(() => document.querySelector(HYDRATED) !== null, {
					timeout: 10_000,
					message: 'it tried again after its code failed online, and woke'
				})
				.toBe(true);
			expect(moves).not.toContain('waking -> failed');
		} finally {
			stop();
		}
	}
);
