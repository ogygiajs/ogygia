// An empty region waiting on a visible wake gets an inline box so the watch can see it; once its wake
// fails (its island's hydrate throws, or its hole runs out of tries) that wait is over, so the failed
// mark ends the box and the region is display:contents again, still without data-hydrated (#2735).
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { observe } from '@ogygia/machine';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';
import { EMPTY_REGION_STYLE_TAG } from '../../src/empty-region-style.ts';

beforeAll(() => document.head.insertAdjacentHTML('beforeend', EMPTY_REGION_STYLE_TAG));

const ep = (id: string, props = 'W3t9XQ') =>
	`/__ogygia__?id=${id}&props=${props}&exp=9999999999&sig=stub`;
const real_fetch = window.fetch;

afterEach(() => {
	window.fetch = real_fetch;
	vi.restoreAllMocks();
	document.body.innerHTML = '';
	_reset();
});

test('an empty region waiting on a visible wake whose hydrate throws stops taking an inline box, without ever being marked hydrated (#2735)', async () => {
	const errors: string[] = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
		errors.push(args.map(String).join(' '));
	});
	document.body.innerHTML =
		'<ogygia-region style="display:contents" wake="visible" entry="/test/browser/fixtures/ThrowsOnMount.svelte"></ogygia-region>';
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	bootDev();
	await expect
		.poll(() => errors.some((e) => e.includes('island_hydrate_failed')), { timeout: 5_000 })
		.toBe(true);
	expect(getComputedStyle(el).display).toBe('contents');
	expect(el.hasAttribute('data-hydrated')).toBe(false);
});

/** A live region whose ticks replace its HTML, as the live program does. */
type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
		url: string;
	}): Promise<void>;
};

function live_host() {
	const live = document.createElement('ogygia-region') as LiveRegion;
	live.setAttribute('live', '');
	document.body.append(live);
	bootDev();
	return (html: string) =>
		live.applyLive({ id: 'failed-wake-box', module: '', props: {}, html, url: ep('livebox01') });
}

const ISLAND = '/test/browser/fixtures/ThrowsOnMount.svelte';
const deferred_island = (endpoint: string) =>
	`<ogygia-region style="display:contents" render="defer" when="visible" wake="visible" entry="${ISLAND}" endpoint="${endpoint}"></ogygia-region>`;

test('a failed hole re-minted away keeps the failed mark while the wake is still failed, and the empty region stays display:contents (#2735)', async () => {
	const errors: string[] = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
		errors.push(args.map(String).join(' '));
	});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	const E1 = ep('clobber0001', 'cHJvcHMx');
	const E2 = ep('clobber0001', 'cHJvcHMy');
	const E3 = ep('clobber0001', 'cHJvcHMz');
	const calls: string[] = [];
	window.fetch = async (input) => {
		const url = String(input);
		calls.push(url);
		if (url.includes('cHJvcHMy'))
			return new Response('', { status: 403, headers: { 'x-ogygia-deny': 'bad-mac' } });
		return new Response('', { status: 200, headers: { 'content-type': 'text/html' } });
	};
	const tick_with = live_host();
	const moves: string[] = [];
	const off = observe((name, _from, to) => {
		if (name === 'hole' && to) moves.push(to.kind);
	});
	try {
		await tick_with(deferred_island(E1));
		const el = document.querySelector<HTMLElement>('ogygia-region:not([live])')!;
		await expect
			.poll(() => errors.some((e) => e.includes('island_hydrate_failed')), { timeout: 5_000 })
			.toBe(true);
		expect(el.hasAttribute('data-og-failed')).toBe(true);
		expect(getComputedStyle(el).display).toBe('contents');

		await tick_with(deferred_island(E2));
		await expect.poll(() => moves.includes('failed'), { timeout: 5_000 }).toBe(true);

		await tick_with(deferred_island(E3));
		await expect.poll(() => moves.filter((m) => m === 'idle').length, { timeout: 5_000 }).toBe(2);
		expect(calls.length).toBe(3);
		expect(el.hasAttribute('data-og-failed'), 'the wake is still failed').toBe(true);
		expect(getComputedStyle(el).display).toBe('contents');
		expect(el.hasAttribute('data-hydrated')).toBe(false);

		el.remove();
		await expect
			.poll(() => el.hasAttribute('data-og-failed'), {
				timeout: 5_000,
				message: 'leaving the page clears the failed mark'
			})
			.toBe(false);
	} finally {
		off();
	}
});

test('a failed hole that recovers when no wake is failed clears the failed mark (#2735)', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	const E1 = ep('recover0001', 'cHJvcHMx');
	const E2 = ep('recover0001', 'cHJvcHMy');
	window.fetch = async (input) => {
		const url = String(input);
		if (url.includes('cHJvcHMx'))
			return new Response('', { status: 403, headers: { 'x-ogygia-deny': 'bad-mac' } });
		return new Response('', { status: 200, headers: { 'content-type': 'text/html' } });
	};
	const tick_with = live_host();
	const hole = (endpoint: string) =>
		`<ogygia-region style="display:contents" render="defer" when="visible" endpoint="${endpoint}"></ogygia-region>`;
	await tick_with(hole(E1));
	const el = document.querySelector<HTMLElement>('ogygia-region:not([live])')!;
	await expect.poll(() => el.hasAttribute('data-og-failed'), { timeout: 5_000 }).toBe(true);
	await tick_with(hole(E2));
	await expect.poll(() => el.hasAttribute('data-hydrated'), { timeout: 5_000 }).toBe(true);
	expect(el.hasAttribute('data-og-failed'), 'hole and wake both at rest').toBe(false);
	expect(getComputedStyle(el).display).toBe('contents');
});

test('an empty deferred region fetched when visible that runs out of tries stops taking an inline box, without ever being marked hydrated (#2735)', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	window.fetch = async () =>
		new Response('', { status: 403, headers: { 'x-ogygia-deny': 'bad-mac' } });
	document.body.innerHTML = `<ogygia-region style="display:contents" render="defer" when="visible" endpoint="${ep('fail00000001')}"></ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	const moves: string[] = [];
	const off = observe((name, _from, to) => {
		if (name === 'hole' && to) moves.push(to.kind);
	});
	try {
		bootDev();
		await expect.poll(() => moves.at(-1), { timeout: 5_000 }).toBe('failed');
		expect(getComputedStyle(el).display).toBe('contents');
		expect(el.hasAttribute('data-hydrated')).toBe(false);
	} finally {
		off();
	}
});

test('a region waiting on anything but a visible wake takes no failed mark when its wake or its hole fails: it never had the box', async () => {
	const errors: string[] = [];
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
		errors.push(args.map(String).join(' '));
	});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	window.fetch = async () =>
		new Response('', { status: 403, headers: { 'x-ogygia-deny': 'bad-mac' } });
	document.body.innerHTML =
		`<ogygia-region style="display:contents" wake="load" entry="${ISLAND}"></ogygia-region>` +
		`<ogygia-region style="display:contents" render="defer" when="load" endpoint="${ep('failload0001')}"></ogygia-region>`;
	const [island, hole] = document.querySelectorAll<HTMLElement>('ogygia-region');
	const failed: string[] = [];
	const off = observe((name, _from, to) => {
		if (to?.kind === 'failed') failed.push(name);
	});
	try {
		bootDev();
		await expect.poll(() => [...failed].sort(), { timeout: 5_000 }).toEqual(['hole', 'wake']);
		expect(errors.some((e) => e.includes('island_hydrate_failed'))).toBe(true);
		expect(island!.hasAttribute('data-og-failed'), 'the island').toBe(false);
		expect(hole!.hasAttribute('data-og-failed'), 'the hole').toBe(false);
	} finally {
		off();
	}
});
