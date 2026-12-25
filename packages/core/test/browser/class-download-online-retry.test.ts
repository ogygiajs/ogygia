import { afterEach, beforeEach, expect, inject, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { stringify } from 'devalue';
import { observe } from '@ogygia/machine';
import { it_with_network_routes, PLAYWRIGHT } from './_browsers.ts';
import { from_b64 } from './b64.ts';
import { wire_loaders } from '../_stubs/region.transportables.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const WAKE = 'test/online-retry-class-wake';
const PAGE = 'test/online-retry-class-page';
const WAKE_FILE = '/fixtures/online-retry-class-wake.ts';
const PAGE_FILE = '/fixtures/online-retry-class-page.ts';
const DEV_RELOADED_AT = 'ogygia:dev:dep-reload';

wire_loaders[WAKE] = [
	() => import('./fixtures/online-retry-class-wake.ts'),
	`.${WAKE_FILE}`,
	import.meta.url
] as const;
wire_loaders[PAGE] = [
	() => import('./fixtures/online-retry-class-page.ts'),
	`.${PAGE_FILE}`,
	import.meta.url
] as const;

const { bootDev } = await import('../../src/runtime/full.ts');
const { REF_WIRE_KEY } = await import('../../src/ref.ts');
const { page_values_ready } = await import('../../src/runtime/wire-classes.ts');
const { class_download_failure, class_given_up } = await import('../../src/class-downloads.ts');
const { runtime_session } = await import('../../src/runtime/session.ts');

let said: string[] = [];
let moves: string[] = [];
let stop = (): void => {};
beforeEach(() => {
	document.body.innerHTML = '';
	sessionStorage.setItem(DEV_RELOADED_AT, String(Date.now()));
	said = [];
	vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
		said.push(a.map(String).join(' '));
	});
	moves = [];
	stop = observe((name, from, to) => {
		if (name === 'wake' && to) moves.push(`${from.kind} -> ${to.kind}`);
	});
});
afterEach(async () => {
	stop();
	vi.restoreAllMocks();
	document.body.innerHTML = '';
	if (PLAYWRIGHT) for (const file of [WAKE_FILE, PAGE_FILE]) await commands.keep_downloads(file);
});

it_with_network_routes(
	'an island whose own props hold a class whose module drops online wakes once the module loads on its backoff (#2288)',
	async () => {
		await commands.drop_downloads(WAKE_FILE, 2);
		document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
		const sidecar = document.querySelector('script[data-ogygia-props]')!;
		const stamp = { stamp: true };
		sidecar.setAttribute('data-og-wire', WAKE);
		sidecar.textContent = stringify(
			{ start: 3, stamp },
			{
				[REF_WIRE_KEY]: (v: unknown) =>
					v === stamp ? { k: 'wire', i: 'w-online-2288', t: `${WAKE}#Stamp`, d: 'x' } : undefined
			}
		);
		bootDev();
		await expect
			.poll(() => document.querySelector('ogygia-region[data-hydrated]') !== null, {
				timeout: 10_000,
				message: 'the island hydrated once its class module came on a later try'
			})
			.toBe(true);
		expect(moves).toContain('waking -> retrying');
		expect(moves).not.toContain('waking -> failed');
		expect(said.filter((s) => s.includes('island_hydrate_failed'))).toEqual([]);
	}
);

it_with_network_routes(
	'a class in the page seed whose module drops online is tried again on the backoff and loads, never given up (#2295)',
	async () => {
		await commands.drop_downloads(PAGE_FILE, 2);
		runtime_session.reset(runtime_session.next_visit());
		const seed = document.createElement('script');
		seed.type = 'application/ogygia-page';
		seed.textContent = `[{"x":["${PAGE}#Stamp"]}]`;
		const region = document.createElement('ogygia-region');
		document.body.append(seed, region);
		await page_values_ready(region);
		expect(class_download_failure(`${PAGE}#Stamp`), 'it loaded on a later try').toBeUndefined();
		expect(class_given_up(`${PAGE}#Stamp`)).toBe(false);
		expect(said.filter((s) => s.includes('transportable_class_missing'))).toEqual([]);
	}
);
