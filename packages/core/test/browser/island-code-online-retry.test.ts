// An island's code whose download fails while the browser says it is online tries again, as a
// hole's fetch does (#2271). Wi-Fi comes back and `online` fires; a moment later the island's file,
// asked for on the socket that died, fails too (Chromium's network-changed error). The wake read
// that as a failure for good, and the region stayed asleep until a reload.
//
// The downloads fail for real, at the network (the `drop_downloads` command: Playwright's
// `route.abort`).
import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { observe } from '@ogygia/machine';
import { it_with_network_routes, PLAYWRIGHT } from './_browsers.ts';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const WAKES = '/fixtures/online-retry-island.ts';
const LEFT = '/fixtures/online-retry-left.ts';
const ONCE = '/fixtures/online-retry-once.ts';
const CLICK = '/fixtures/online-retry-click.ts';
const HYDRATED = 'ogygia-region[data-hydrated]';
/** The dev runtime's guard against reloading a tab twice in a row (runtime/stale-deps.ts): set, an
 *  island that fails to load stays failed here instead of reloading the test's frame. */
const DEV_RELOADED_AT = 'ogygia:dev:dep-reload';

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
		if (name === 'wake' && to) moves.push(`${from.kind} -> ${to.kind}`);
	});
});
afterEach(async () => {
	stop();
	vi.restoreAllMocks();
	delete (navigator as unknown as Record<string, unknown>).onLine;
	document.body.innerHTML = '';
	if (PLAYWRIGHT)
		for (const file of [WAKES, LEFT, ONCE, CLICK]) await commands.keep_downloads(file);
});

function island(entry: string): HTMLElement {
	document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	el.setAttribute('entry', entry);
	bootDev();
	return el;
}

it_with_network_routes(
	'an island whose code fails to download just after the browser is back online still wakes',
	async () => {
		// offline: its load and the load's fresh-URL retry both drop. Back online: the two loads of
		// its next wake drop too (the socket that died), and the ones after get through.
		await commands.drop_downloads(WAKES, 4);
		online = false;
		island(`/test/browser${WAKES}`);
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
	}
);

it_with_network_routes(
	'an island that leaves the page while it waits to try its code again never arms or wakes again',
	async () => {
		await commands.drop_downloads(LEFT, 1_000);
		const el = island(`/test/browser${LEFT}`);
		await expect.poll(() => moves.includes('waking -> retrying'), { timeout: 10_000 }).toBe(true);
		el.remove();
		await expect.poll(() => moves.at(-1), { timeout: 5_000 }).toBe('retrying -> cold');
		const left = moves.length;
		// well past its backoff (0.5 s), and its next one (1 s)
		await new Promise((r) => setTimeout(r, 2_000));
		expect(moves.slice(left), 'its timer left with it').toEqual([]);
		expect(el.hasAttribute('data-hydrated')).toBe(false);
	}
);

it_with_network_routes(
	'an island whose code tries run out says island_load_failed exactly once',
	async () => {
		const said: string[] = [];
		vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
			said.push(a.map(String).join(' '));
		});
		await commands.drop_downloads(ONCE, 1_000);
		island(`/test/browser${ONCE}`);
		await expect.poll(() => moves.includes('waking -> failed'), { timeout: 10_000 }).toBe(true);
		expect(moves.filter((m) => m === 'waking -> retrying')).toHaveLength(2);
		// (a little longer, so a late second report, the bug, is heard too)
		await new Promise((r) => setTimeout(r, 300));
		expect(said.filter((s) => s.includes('island_load_failed'))).toHaveLength(1);
	}
);

test('an island whose code the server answered for (a 404) says so at once, with no retry', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	island('/test/browser/fixtures/no-such-island-2271.ts');
	await expect.poll(() => moves.includes('waking -> failed'), { timeout: 10_000 }).toBe(true);
	expect(moves).not.toContain('waking -> retrying');
});

it_with_network_routes(
	'a visitor’s click on an island whose code waits to try again is not held for the network, and the island still wakes after its backoff',
	async () => {
		const said: string[] = [];
		vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
			said.push(a.map(String).join(' '));
		});
		await commands.drop_downloads(CLICK, 2);
		document.body.innerHTML = from_b64(inject('counter_ssr_b64')).replace(
			'wake="load"',
			'wake="interaction"'
		);
		const el = document.querySelector<HTMLElement>('ogygia-region')!;
		el.setAttribute('entry', `/test/browser${CLICK}`);
		bootDev();
		el.querySelector('button')!.dispatchEvent(
			new MouseEvent('click', { bubbles: true, cancelable: true })
		);
		await expect.poll(() => moves.includes('waking -> retrying'), { timeout: 10_000 }).toBe(true);
		await expect
			.poll(() => said.some((s) => s.includes('interaction_hydrate_failed')), {
				timeout: 5_000,
				message: 'the held click was let go, not kept for the network'
			})
			.toBe(true);
		await expect.poll(() => el.hasAttribute('data-hydrated'), { timeout: 10_000 }).toBe(true);
	}
);
