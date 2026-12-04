// Every `regionMount` a region's lifetime tells gets exactly one `regionUnmount` (the plugin docs'
// table of hooks): a plugin that pairs them keeps no region its wake let go. A failed wake, a
// first effect that throws and a later render that throws each tell it once, after `regionFailed`,
// and the region's teardown tells nothing more; a lifetime torn down while it wakes, or once its
// island is live, tells it once at its teardown.
import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { observe } from '@ogygia/machine';
import { from_b64 } from './b64.ts';
import { hear_none, subscribe_realms } from '../_hooks.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { region_now } from '../../src/runtime/rules.ts';
import { rig_gate, rig_on_call, type OnCall } from './fixtures/rig-hooks.ts';

let told: Array<{ hook: string; el: Element; entry?: string }> = [];
const hook =
	(name: string) =>
	(e: { el: Element; entry?: string }): void =>
		void told.push({ hook: name, el: e.el, entry: e.entry });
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

beforeEach(() => {
	document.body.innerHTML = '';
	told = [];
	subscribe_realms(realms);
	vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
	rig_on_call(null);
	vi.restoreAllMocks();
	hear_none();
	document.body.innerHTML = '';
});

/** A region whose island is the rig's probe (fixtures/rig-entry.ts), its own code doing `on_call`,
 *  woken by a touch; its gate opened when `open` is true. The steps its wake takes, as taken. */
function woken(name: string, on_call: OnCall, open = true) {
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
	if (open) rig_gate(name).resolve();
	return { el, entry, wake, stop };
}

const settled = () => new Promise((r) => setTimeout(r, 100));

/** The hooks told of `el`, in order. */
const of = (el: Element) => told.filter((t) => t.el === el).map((t) => t.hook);

/** Takes `el` off the page and lets its teardown run. */
async function leaves(el: Element): Promise<void> {
	el.remove();
	await settled();
}

const FAILURES: Array<{ kind: string; on_call: OnCall; awake_first: boolean }> = [
	{
		kind: 'a component that throws as it hydrates',
		on_call: (code) => {
			if (code === 'mount') throw new Error('the component throws');
			return undefined;
		},
		awake_first: false
	},
	{
		kind: 'a first effect that throws',
		on_call: (code) => {
			if (code === 'effects') throw new Error('the first effect throws');
			return undefined;
		},
		awake_first: false
	},
	{
		kind: 'a later render that throws',
		on_call: (code, again) => {
			if (code === 'mount') queueMicrotask(() => setTimeout(() => again!(), 50));
			if (code === 'render') throw new Error('the render throws');
			return undefined;
		},
		awake_first: true
	}
];

for (const [n, { kind, on_call, awake_first }] of FAILURES.entries()) {
	test(`a region failed by ${kind} tells regionUnmount once for its regionMount, after regionFailed, and its teardown tells nothing more`, async () => {
		const { el, entry, wake, stop } = woken(`mount-pairs-fails-${n}`, on_call);
		try {
			if (awake_first) await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('awake');
			await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
			await settled();
			expect(of(el), 'paired as it fails').toEqual([
				'regionMount',
				'regionFailed',
				'regionUnmount'
			]);
			await leaves(el);
		} finally {
			stop();
		}
		expect(of(el), 'its teardown tells nothing more').toEqual([
			'regionMount',
			'regionFailed',
			'regionUnmount'
		]);
		expect(
			told.filter((t) => t.hook === 'regionUnmount').map((t) => t.entry),
			'the unmount names the entry its mount named'
		).toEqual([entry]);
	});
}

test('a live region tells regionUnmount once for its regionMount, as its teardown ends its lifetime', async () => {
	const { el, wake, stop } = woken('mount-pairs-live', () => undefined);
	try {
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('awake');
		await settled();
		expect(of(el), 'owed while it lives').toEqual(['regionMount']);
		await leaves(el);
	} finally {
		stop();
	}
	expect(of(el)).toEqual(['regionMount', 'regionUnmount']);
});

test('a region torn down while it wakes tells regionUnmount once for its regionMount, though its island never went live', async () => {
	const { el, wake, stop } = woken('mount-pairs-gone-waking', () => undefined, false);
	try {
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('waking');
		expect(of(el)).toEqual(['regionMount']);
		await leaves(el);
		rig_gate('mount-pairs-gone-waking').resolve();
		await settled();
	} finally {
		stop();
	}
	expect(of(el)).toEqual(['regionMount', 'regionUnmount']);
});
