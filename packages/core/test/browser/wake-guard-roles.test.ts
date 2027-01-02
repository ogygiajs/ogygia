// The wake's two less-pinned guards own roles the other guards cannot cover: the wake visit's
// task cancels an in-flight island wake on a connected `#sleep()` (the region stays on the page,
// its life and mailbox open), and `turn.wait`'s `isConnected` check stops a wake whose wait comes
// back after its region was taken off the page, before the teardown microtask runs.
import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { observe } from '@ogygia/machine';
import { from_b64 } from './b64.ts';
import { hear_none, subscribe_realms } from '../_hooks.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../_frames.ts';
import { region_now } from '../../src/runtime/rules.ts';
import { hold_slots, slots_of } from '../../src/runtime/load-scheduler.ts';
import { give_turn, hold_turns, turn_waiting } from '../../src/runtime/schedule.ts';
import { rig_gate, rig_on_call, type OnCall } from './fixtures/rig-hooks.ts';
import type { LoadStartedEvent } from '../../src/contract/runtime-hooks.ts';

const RIG_ENTRY = '/test/browser/fixtures/rig-entry.ts';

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
let on_started: ((e: LoadStartedEvent) => void) | null = null;
let calls: string[] = [];
const realms = [
	{
		name: 'test',
		client: {
			hooks: {
				regionMount: () => void told.push('regionMount'),
				regionUnmount: () => void told.push('regionUnmount'),
				regionHydrated: () => void told.push('regionHydrated'),
				loadStarted: (e: LoadStartedEvent) => on_started?.(e)
			}
		}
	}
];
const tick = (ms = 300) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
	told = [];
	calls = [];
	on_started = null;
	subscribe_realms(realms);
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	on_started = null;
	hold_slots(null);
	hold_turns(false);
	hear_none();
	rig_on_call(null);
	vi.restoreAllMocks();
	document.body.innerHTML = '';
	_reset();
});

const calls_of = (callback: OnCall): void => {
	rig_on_call((code, again) => {
		calls.push(code);
		return callback(code, again);
	});
};

test('a static tick on a connected live region cancels its gated in-flight island wake, and the superseded island never loads or mounts', async () => {
	const gate = 'wake-guard-sleep';
	const entry = `${RIG_ENTRY}?${gate}`;
	hold_slots((label) => label === entry);
	rig_gate(gate).resolve();
	calls_of(() => undefined);
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev(realms);
	const moves: string[] = [];
	const stop = observe((name, _from, to) => {
		if (name === 'wake' && to) moves.push(to.kind);
	});
	let hydrated = 0;
	el.addEventListener('ogygia:hydrated', () => hydrated++);
	try {
		void el.applyLive({
			id: gate,
			module: entry,
			props: {},
			html: from_b64(inject('rig_render_b64')),
			hydrate: 'load'
		});
		await expect.poll(() => slots_of(entry).waiting, { timeout: 5_000 }).toBe(1);
		expect(region_now(el)?.wake).toBe('waking');
		void el.applyLive({
			id: gate,
			module: '',
			props: {},
			html: '<p data-testid="static">static</p>'
		});
		await expect
			.poll(() => el.querySelector('[data-testid="static"]')?.textContent, { timeout: 5_000 })
			.toBe('static');
		expect(el.isConnected, 'the region stays on the page').toBe(true);
		expect(region_now(el)?.life, 'its life stays open').not.toBe('detached');
		expect(region_now(el)?.wake, 'the static tick sleeps the wake').toBe('cold');
		hold_slots(null);
		await expect.poll(() => slots_of(entry).waiting, { timeout: 5_000 }).toBe(0);
		await tick();
		expect(calls, 'the superseded island never loaded').not.toContain('module');
		expect(hydrated, 'and never mounted').toBe(0);
		expect(el.querySelector('[data-testid="static"]')?.textContent).toBe('static');
		expect(region_now(el)?.wake).toBe('cold');
		expect(region_now(el)?.life).not.toBe('detached');
		expect(moves, 'the wake never reached awake').not.toContain('awake');
	} finally {
		stop();
	}
});

test('a region taken off the page in the same task its load slot comes never starts its island fetch', async () => {
	const gate = 'wake-guard-slot-removed';
	const entry = `${RIG_ENTRY}?${gate}`;
	let armed = false;
	let el!: HTMLElement;
	on_started = (e) => {
		if (!armed || e.label !== entry) return;
		armed = false;
		queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => el.remove())));
	};
	hold_slots((label) => label === entry);
	rig_gate(gate).resolve();
	calls_of(() => undefined);
	document.body.innerHTML = `<ogygia-region wake="load" entry="${entry}">${from_b64(inject('rig_render_b64'))}</ogygia-region>`;
	el = document.querySelector('ogygia-region')!;
	bootDev(realms);
	await expect.poll(() => slots_of(entry).waiting, { timeout: 5_000 }).toBe(1);
	armed = true;
	hold_slots(null);
	await expect.poll(() => region_now(el)?.life, { timeout: 5_000 }).toBe('detached');
	await tick();
	expect(calls, 'the island was never asked for').not.toContain('module');
	expect(el.hasAttribute('data-hydrated')).toBe(false);
	expect(told).not.toContain('regionHydrated');
	expect(told.filter((h) => h === 'regionMount')).toHaveLength(
		told.filter((h) => h === 'regionUnmount').length
	);
	expect(region_now(el)?.wake).toBe('cold');
});

test('a region taken off the page in the same task its hydrate turn comes never mounts its island', async () => {
	const gate = 'wake-guard-turn';
	const entry = `${RIG_ENTRY}?${gate}`;
	hold_turns(true);
	rig_gate(gate).resolve();
	calls_of(() => undefined);
	document.body.innerHTML = `<ogygia-region wake="load" entry="${entry}">${from_b64(inject('rig_render_b64'))}</ogygia-region>`;
	const el = document.querySelector('ogygia-region')!;
	const head_open = document.createComment('wake-guard-head-open');
	const head_close = document.createComment('');
	document.head.append(head_open, head_close);
	bootDev(realms);
	let armed = false;
	const stop = observe((machine, _from, to) => {
		if (!armed || machine !== 'hydrate-drain' || to?.kind !== 'idle') return;
		armed = false;
		queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => el.remove())));
	});
	try {
		await expect.poll(() => turn_waiting(el), { timeout: 10_000 }).toBe(true);
		await expect.poll(() => region_now(el)?.wake, { timeout: 10_000 }).toBe('waking');
		armed = true;
		give_turn(el);
		await expect.poll(() => region_now(el)?.life, { timeout: 5_000 }).toBe('detached');
		await tick();
		expect(calls, 'the island never mounted').not.toContain('mount');
		expect(head_open.isConnected, 'its hydrate step never ran').toBe(true);
		expect(el.hasAttribute('data-hydrated')).toBe(false);
		expect(told).not.toContain('regionHydrated');
		expect(region_now(el)?.live).toBe(false);
	} finally {
		stop();
		head_open.remove();
		head_close.remove();
	}
});
