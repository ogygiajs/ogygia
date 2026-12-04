// A region's own failure once its component's code returned (#2296): a first `$effect` or `onMount`
// that throws fails the wake it mounted in, and a later render that throws fails the woken region.
// Each is said once with its own code, tells the `regionFailed` hook while the region is still the
// page's, and takes the island down, its markup gone. A region that the throwing code itself took off
// the page has its failure said all the same (AGENTS.md: every failure is reported with a code).
import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { observe } from '@ogygia/machine';
import { from_b64 } from './b64.ts';
import { hear_none, subscribe_realms } from '../_hooks.ts';
import type { RegionFailedEvent } from '../../src/contract/runtime-hooks.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { region_now } from '../../src/runtime/rules.ts';
import { rig_gate, rig_on_call, type OnCall } from './fixtures/rig-hooks.ts';

let errors: unknown[][] = [];
let heard: RegionFailedEvent[] = [];
const realms = [
	{
		name: 'test',
		client: {
			hooks: { regionFailed: (e: RegionFailedEvent) => void heard.push(e) }
		}
	}
];

beforeEach(() => {
	document.body.innerHTML = '';
	errors = [];
	heard = [];
	subscribe_realms(realms);
	vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
});
afterEach(() => {
	rig_on_call(null);
	vi.restoreAllMocks();
	hear_none();
	document.body.innerHTML = '';
});

/** How many times `code` was said naming `entry`. */
const said = (code: string, entry: string): number => {
	const link = `https://ogygiajs.dev/e/${code}?${new URLSearchParams({ entry })}`;
	return errors.filter((args) =>
		args.some((a) => a instanceof Error && a.message.split('\n').includes(link))
	).length;
};

/** A region whose island is the rig's probe (fixtures/rig-entry.ts), its own code doing `on_call`,
 *  woken by a touch; the steps its wake takes, as they are taken. */
function woken(name: string, on_call: OnCall) {
	const entry = `/test/browser/fixtures/rig-entry.ts?${name}`;
	document.body.innerHTML = `<ogygia-region wake="interaction" entry="${entry}">${from_b64(inject('rig_render_b64'))}</ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	rig_on_call(on_call);
	bootDev(realms);
	const wake: string[] = [];
	const stop = observe((_name, _from, to, machine) => {
		if (machine === region_now(el)?.runs[1] && to) wake.push(to.kind);
	});
	el.querySelector('[data-rig]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
	rig_gate(name).resolve();
	return { el, entry, wake, stop };
}

const settled = () => new Promise((r) => setTimeout(r, 100));

test('an island whose first onMount throws fails its own wake: said once as a failed hydrate, never awake, the regionFailed hook told once, its island taken down', async () => {
	const { el, entry, wake, stop } = woken('first-effect-throws', (code) => {
		if (code === 'effects') throw new Error('the first effect throws');
		return undefined;
	});
	try {
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
		await settled();
	} finally {
		stop();
	}
	expect(said('island_hydrate_failed', entry), 'said once, as a failed hydrate').toBe(1);
	expect(said('region_rerender_failed', entry), 'not as a failed re-render').toBe(0);
	expect(wake, 'never awake').not.toContain('awake');
	expect(heard.map((e) => e.el === el)).toEqual([true]);
	expect(region_now(el)?.live, 'its island taken down').toBe(false);
	expect(el.querySelector('[data-rig]'), 'its markup gone').toBeNull();
});

test('an island whose own code throws as it hydrates fails its wake and leaves the server markup as it was', async () => {
	const server = from_b64(inject('rig_render_b64'));
	const { el, entry, wake, stop } = woken('component-throws', (code) => {
		if (code === 'mount') throw new Error('the component throws');
		return undefined;
	});
	try {
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
		await settled();
	} finally {
		stop();
	}
	expect(said('island_hydrate_failed', entry), 'said once').toBe(1);
	expect(region_now(el)?.live).toBe(false);
	expect(el.innerHTML, 'the server markup stays as it is').toBe(server);
});

test('a woken region whose later render throws is taken down: said once as a failed re-render, failed, the regionFailed hook told once, it holds no island and its markup is gone', async () => {
	let rerender: (() => void) | undefined;
	const { el, entry, wake, stop } = woken('render-throws', (code, again) => {
		if (code === 'mount') rerender = again;
		if (code === 'render') throw new Error('the render throws');
		return undefined;
	});
	try {
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('awake');
		expect(region_now(el)?.live).toBe(true);
		rerender!();
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
		await settled();
	} finally {
		stop();
	}
	expect(said('region_rerender_failed', entry), 'said once, as a failed re-render').toBe(1);
	expect(said('island_hydrate_failed', entry)).toBe(0);
	expect(heard.map((e) => e.el === el)).toEqual([true]);
	expect(region_now(el)?.live, 'its island taken down').toBe(false);
	expect(el.querySelector('[data-rig]'), 'its markup gone').toBeNull();
});

test('a render a first effect queued for a few microtasks later, that throws, is said once whichever step of the wake it lands in', async () => {
	for (let later = 0; later <= 24; later++) {
		errors = [];
		heard = [];
		let rerender: (() => void) | undefined;
		const { el, entry, wake, stop } = woken(`effect-queues-a-throw-${later}`, (code, again) => {
			if (code === 'mount') rerender = again;
			if (code === 'render') throw new Error('the render throws');
			if (code !== 'effects') return undefined;
			let left = later;
			const on = () => (left-- > 0 ? queueMicrotask(on) : rerender!());
			queueMicrotask(on);
			return undefined;
		});
		try {
			await expect
				.poll(() => wake.at(-1), {
					timeout: 5_000,
					message: `${later} microtasks later`
				})
				.toBe('failed');
			await settled();
		} finally {
			stop();
		}
		const told = said('island_hydrate_failed', entry) + said('region_rerender_failed', entry);
		expect(told, `${later} microtasks later: said once`).toBe(1);
		expect(
			heard.map((e) => e.el === el),
			`${later} microtasks later`
		).toEqual([true]);
		expect(region_now(el)?.live, `${later} microtasks later: taken down`).toBe(false);
		document.body.innerHTML = '';
	}
});

test('a first effect that takes its own region off the page and then throws is said once, as a failed hydrate', async () => {
	const { el, entry, stop } = woken('first-effect-leaves-and-throws', (code) => {
		if (code !== 'effects') return undefined;
		document.querySelector('ogygia-region')?.remove();
		throw new Error('the first effect throws');
	});
	try {
		await expect
			.poll(() => said('island_hydrate_failed', entry), {
				timeout: 5_000,
				message: 'the effect’s throw is said'
			})
			.toBe(1);
		await settled();
	} finally {
		stop();
	}
	expect(said('island_hydrate_failed', entry), 'once').toBe(1);
	expect(heard, 'the region is no longer the page’s: no hook is told').toEqual([]);
	expect(region_now(el)?.live).toBe(false);
});

test('a later render that takes its own region off the page and then throws is said once, as a failed re-render', async () => {
	let rerender: (() => void) | undefined;
	const { el, entry, wake, stop } = woken('render-leaves-and-throws', (code, again) => {
		if (code === 'mount') rerender = again;
		if (code !== 'render') return undefined;
		document.querySelector('ogygia-region')?.remove();
		throw new Error('the render throws');
	});
	try {
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('awake');
		rerender!();
		await expect
			.poll(() => said('region_rerender_failed', entry), {
				timeout: 5_000,
				message: 'the render’s throw is said'
			})
			.toBe(1);
		await settled();
	} finally {
		stop();
	}
	expect(said('region_rerender_failed', entry), 'once').toBe(1);
	expect(heard, 'the region is no longer the page’s: no hook is told').toEqual([]);
	expect(region_now(el)?.live).toBe(false);
});
