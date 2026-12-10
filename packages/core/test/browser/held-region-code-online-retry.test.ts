// A held region's island whose code fails to download while the browser is offline wakes once it is
// back online, as an island's does (#891, #2646). Its tick swapped the server HTML in and loaded
// the island; offline, the file and its fresh-URL retry both failed. The held region's hydrate read
// that as a failure for good: its HTML stayed, its button did nothing, until a reload. It now wakes
// on the region's wake machine, under the same rule as an island.
//
// The downloads fail for real, at the network (the `drop_downloads` command: Playwright's
// `route.abort`).
import { afterEach, beforeEach, expect, inject, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { observe } from '@ogygia/machine';
import { it_with_network_routes, PLAYWRIGHT } from './_browsers.ts';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const HELD = '/fixtures/online-retry-held.ts';
/** The dev runtime's guard against reloading a tab twice in a row (runtime/stale-deps.ts): set, an
 *  island that fails to load stays failed here instead of reloading the test's frame. */
const DEV_RELOADED_AT = 'ogygia:dev:dep-reload';

type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
		hydrate?: string;
	}): Promise<void>;
};

let online = true;
let moves: string[] = [];
let stop = (): void => {};
beforeEach(() => {
	document.body.innerHTML = '';
	sessionStorage.setItem(DEV_RELOADED_AT, String(Date.now()));
	online = true;
	Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
	moves = [];
	stop = observe((name, from, to) => {
		if ((name === 'wake' || name === 'live-region') && to)
			moves.push(`${name} ${from.kind} -> ${to.kind}`);
	});
});
afterEach(async () => {
	stop();
	vi.restoreAllMocks();
	delete (navigator as unknown as Record<string, unknown>).onLine;
	document.body.innerHTML = '';
	_reset();
	if (PLAYWRIGHT) await commands.keep_downloads(HELD);
});

it_with_network_routes(
	"a held region whose island's code failed to download offline wakes once the browser is back online, and its button works",
	async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		// offline: its load and the load's fresh-URL retry both drop; back online, the file comes
		await commands.drop_downloads(HELD, 2);
		online = false;
		const el = document.createElement('ogygia-region') as LiveRegion;
		el.setAttribute('live', '');
		document.body.append(el);
		bootDev();
		await el.applyLive({
			id: 'held-online-retry',
			module: `/test/browser${HELD}`,
			props: { start: 5 },
			html: from_b64(inject('counter_render_b64')),
			hydrate: 'load'
		});
		await expect
			.poll(() => moves.includes('wake waking -> offline'), {
				timeout: 10_000,
				message: 'its failed download waits for the network'
			})
			.toBe(true);
		expect(el.querySelector('[data-testid="count"]')?.textContent, 'its server HTML stays').toBe(
			'5'
		);
		expect(moves, 'the tick waits with its wake').not.toContain('live-region hydrating -> failed');
		online = true;
		window.dispatchEvent(new Event('online'));
		await expect
			.poll(() => el.hasAttribute('data-hydrated'), {
				timeout: 10_000,
				message: 'it tried again once back online, and woke'
			})
			.toBe(true);
		expect(moves).toContain('live-region hydrating -> live');
		el.querySelector('button')!.click();
		await expect.poll(() => el.querySelector('[data-testid="count"]')?.textContent).toBe('6');
	}
);
