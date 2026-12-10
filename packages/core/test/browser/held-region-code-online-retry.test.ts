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
import { hear_none, subscribe_realms } from '../_hooks.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const HELD = '/fixtures/online-retry-held.ts';
const TICK = '/fixtures/online-retry-held-tick.ts';
const THROWS = '/fixtures/online-retry-held-throws.ts';
const LEFT = '/fixtures/online-retry-held-left.ts';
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

let told: string[] = [];
const hook = (name: string) => (): void => void told.push(name);
const realms = [
	{
		name: 'test',
		client: {
			hooks: {
				regionMount: hook('regionMount'),
				regionUnmount: hook('regionUnmount'),
				regionFailed: hook('regionFailed')
			}
		}
	}
];

let online = true;
let moves: string[] = [];
let stop = (): void => {};
beforeEach(() => {
	document.body.innerHTML = '';
	sessionStorage.setItem(DEV_RELOADED_AT, String(Date.now()));
	online = true;
	Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
	moves = [];
	told = [];
	subscribe_realms(realms);
	stop = observe((name, from, to) => {
		if ((name === 'wake' || name === 'live-region') && to)
			moves.push(`${name} ${from.kind} -> ${to.kind}`);
	});
});
afterEach(async () => {
	stop();
	vi.restoreAllMocks();
	hear_none();
	delete (navigator as unknown as Record<string, unknown>).onLine;
	document.body.innerHTML = '';
	_reset();
	if (PLAYWRIGHT)
		for (const file of [HELD, TICK, THROWS, LEFT]) await commands.keep_downloads(file);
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
		bootDev(realms);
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

const label = (text: string) => from_b64(inject('label_render_b64')).replace('one', text);

/** A held region whose island is `file`, its first two downloads dropped while the browser is
 *  offline: its first tick waits for the network. */
async function held_offline(file: string): Promise<LiveRegion> {
	await commands.drop_downloads(file, 2);
	online = false;
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev(realms);
	await el.applyLive({
		id: file,
		module: `/test/browser${file}`,
		props: { text: 'first' },
		html: label('first'),
		hydrate: 'load'
	});
	await expect.poll(() => moves.includes('wake waking -> offline'), { timeout: 10_000 }).toBe(true);
	return el;
}

const shown = (el: Element) => el.querySelector('[data-testid="label"]')?.textContent;
const settled = () => new Promise((r) => setTimeout(r, 300));
const back_online = () => {
	online = true;
	window.dispatchEvent(new Event('online'));
};

it_with_network_routes(
	'a same-module tick while the held region waits for the network: its props reach the island once it wakes',
	async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const el = await held_offline(TICK);
		await el.applyLive({
			id: TICK,
			module: `/test/browser${TICK}`,
			props: { text: 'second' },
			html: label('second'),
			hydrate: 'load'
		});
		expect(moves.filter((m) => m.startsWith('live-region'))).toEqual([
			'live-region idle -> hydrating'
		]);
		back_online();
		await expect.poll(() => el.hasAttribute('data-hydrated'), { timeout: 10_000 }).toBe(true);
		await expect.poll(() => shown(el)).toBe('second');
	}
);

it_with_network_routes(
	"a held region whose island throws as it takes a tick's props, once woken, ends failed: taken down, said once, mount and unmount paired, and a later tick does not reach it",
	async () => {
		const said: string[] = [];
		vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
			said.push(a.map(String).join(' '));
		});
		const el = await held_offline(THROWS);
		// (props that throw as the dev prop guard reads them: pushed once the island is live)
		const throwing = new Proxy(
			{},
			{
				getPrototypeOf() {
					throw new Error('the props throw');
				}
			}
		);
		await el.applyLive({
			id: THROWS,
			module: `/test/browser${THROWS}`,
			props: throwing,
			html: label('second'),
			hydrate: 'load'
		});
		back_online();
		await expect
			.poll(() => moves.includes('live-region live -> failed'), { timeout: 10_000 })
			.toBe(true);
		await settled();
		expect(
			said.filter((s) => s.includes('/e/island_')),
			'said once'
		).toHaveLength(1);
		expect(told.slice(-3), 'paired, after regionFailed').toEqual([
			'regionMount',
			'regionFailed',
			'regionUnmount'
		]);
		expect(told.filter((t) => t === 'regionMount').length).toBe(
			told.filter((t) => t === 'regionUnmount').length
		);
		await el.applyLive({
			id: THROWS,
			module: `/test/browser${THROWS}`,
			props: { text: 'third' },
			html: label('third'),
			hydrate: 'load'
		});
		await expect.poll(() => shown(el)).toBe('third');
		expect(moves.at(-1), 'the later tick shows its HTML and loads nothing').toBe(
			'live-region live -> failed'
		);
	}
);

it_with_network_routes(
	'a held region taken off the page while it waits for the network never loads or wakes again, and its mounts are paired',
	async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const el = await held_offline(LEFT);
		el.remove();
		await expect.poll(() => moves.includes('wake offline -> cold'), { timeout: 5_000 }).toBe(true);
		expect(moves).toContain('live-region hydrating -> idle');
		const left = moves.length;
		back_online();
		await settled();
		expect(moves.slice(left), 'its online listener left with it').toEqual([]);
		expect(el.hasAttribute('data-hydrated')).toBe(false);
		expect(told.filter((t) => t === 'regionMount').length).toBe(
			told.filter((t) => t === 'regionUnmount').length
		);
	}
);
