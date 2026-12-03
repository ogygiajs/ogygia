// A woken region whose later render throws says so where a failed wake says it: the coded console
// line, the `regionFailed` hook and the devtools event (#2296).
// (devtools on for this file: the gate is read off the global when the module is first imported)
import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { from_b64 } from './b64.ts';
import type { RegionFailedEvent } from '../../src/contract/runtime-hooks.ts';

(globalThis as unknown as { __OGYGIA_DEVTOOLS__: boolean }).__OGYGIA_DEVTOOLS__ = true;
const { subscribe_realms, hear_none } = await import('../_hooks.ts');
const { snapshot, clear, configure } = await import('../../src/events/bus.ts');
const { bootDev } = await import('../../src/runtime/full.ts');
const { observe } = await import('@ogygia/machine');
const { mark_live_head } = await import('./_response-mark.ts');

const THROWS_ON_MOUNT = '/test/browser/fixtures/ThrowsOnMount.svelte';
type LiveRegion = HTMLElement & {
	applyLive(desc: {
		id: string;
		module: string;
		props: Record<string, unknown>;
		html: string;
		hydrate?: string;
	}): Promise<void>;
};

let errors: string[] = [];
let heard: RegionFailedEvent[] = [];
/** The test's realm, as an app's entry hands its realms to the boot. */
const realms = [
	{
		name: 'test',
		client: { hooks: { regionFailed: (e: RegionFailedEvent) => void heard.push(e) } }
	}
];

beforeEach(() => {
	document.body.innerHTML = '';
	errors = [];
	heard = [];
	clear();
	configure({ active: true, cap: 4096 });
	subscribe_realms(realms);
	vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
		errors.push(a.map(String).join(' '));
	});
});
afterEach(() => {
	vi.restoreAllMocks();
	hear_none();
});

test('a woken region whose render throws after a click says so once: on the console, the regionFailed hook and a devtools event', async () => {
	document.body.innerHTML = from_b64(inject('throws_on_click_ssr_b64'));
	const region = document.querySelector('ogygia-region') as HTMLElement;
	bootDev(realms);
	await expect.poll(() => region.hasAttribute('data-hydrated'), { timeout: 10_000 }).toBe(true);
	expect(heard, 'nothing failed while it woke').toEqual([]);

	await userEvent.click(region.querySelector('button')!);
	await expect
		.poll(() => errors.filter((e) => e.includes('region_rerender_failed')).length)
		.toBe(1);
	expect(heard.map((e) => [e.el === region, e.message])).toEqual([
		[true, 'a render after the wake threw']
	]);
	const failed = snapshot().filter((e) => e.name === 'region.hydrate.failed');
	expect(failed.map((e) => (e as unknown as { message: string }).message)).toEqual([
		'a render after the wake threw'
	]);
});

test('a live region whose first effect throws as it hydrates fails that hydrate: never live, said once, the regionFailed hook told, and its next tick pushes nothing into it', async () => {
	const unmark = mark_live_head();
	const live = document.createElement('ogygia-region') as LiveRegion;
	live.setAttribute('live', '');
	document.body.append(live);
	bootDev(realms);
	const steps: string[] = [];
	const off = observe((name, _from, to) => {
		if (name === 'live-region' && to) steps.push(to.kind);
	});
	const tick = (text: string) =>
		live.applyLive({
			id: 'live-mount-throws',
			module: THROWS_ON_MOUNT,
			props: { text },
			html: from_b64(inject('throws_on_mount_render_b64')),
			hydrate: 'load'
		});
	try {
		await tick('one');
		await expect.poll(() => steps.includes('failed'), { timeout: 10_000 }).toBe(true);
		await tick('two');
		await new Promise((r) => setTimeout(r, 100));
	} finally {
		off();
		unmark();
	}
	expect(steps, 'never live').not.toContain('live');
	expect(errors.filter((e) => e.includes('island_hydrate_failed')).length, 'said once').toBe(1);
	expect(errors.filter((e) => e.includes('region_rerender_failed'))).toEqual([]);
	expect(heard.map((e) => [e.el === live, e.message])).toEqual([[true, 'a first effect threw']]);
	expect(live.querySelector('p')?.textContent, 'no props pushed into it').not.toBe('two');
});
