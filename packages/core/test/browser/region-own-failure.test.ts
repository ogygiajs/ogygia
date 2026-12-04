import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { observe } from '@ogygia/machine';
import Counter from './fixtures/Counter.svelte';
import { dead_hits, dead_hits_reset } from './fixtures/dead-click-hits.ts';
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

test('an island whose own code throws as it hydrates fails its wake, says the component’s own error, and leaves the server markup as it was', async () => {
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
	const told = errors.find((args) =>
		args.some((a) => a instanceof Error && a.message.includes('/e/island_hydrate_failed'))
	);
	expect(
		told?.map((a) => (a instanceof Error ? a.message.split('\n')[0] : a)).at(-1),
		'the error said is the component’s own'
	).toBe('the component throws');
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

/** A region whose island (fixtures/DeadClick.svelte) has a button with a click handler and a child
 *  that throws as it hydrates, beside another Svelte root on the page that delegates clicks too; the
 *  steps its wake takes, and the clicks its region hears on its `#dead` button. */
function dead_click(name: string) {
	const entry = `/test/browser/fixtures/dead-click-entry.ts?${name}`;
	document.body.innerHTML = `<div id="other"></div><ogygia-region wake="interaction" entry="${entry}">${from_b64(inject('dead_click_render_b64'))}</ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	const server = el.innerHTML;
	dead_hits_reset();
	const other = mount(Counter, { target: document.getElementById('other')!, props: { start: 1 } });
	flushSync();
	const clicks: Element[] = [];
	el.addEventListener('click', (e) => {
		const at = (e.target as Element).closest('#dead');
		if (at) clicks.push(at);
	});
	bootDev(realms);
	const wake: string[] = [];
	const stop = observe((_name, _from, to, machine) => {
		if (machine === region_now(el)?.runs[1] && to) wake.push(to.kind);
	});
	const failed = async () => {
		try {
			await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
			await new Promise((r) => setTimeout(r, 300));
		} finally {
			stop();
		}
	};
	return { el, server, entry, clicks, failed, done: () => void unmount(other) };
}

test('a click on the server markup a failed hydrate put back runs none of the failed component’s handlers', async () => {
	const { el, server, entry, clicks, failed, done } = dead_click('direct');
	try {
		el.querySelector('#dead')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await failed();
		expect(said('island_hydrate_failed', entry), 'said once').toBe(1);
		expect(el.innerHTML, 'the server markup stays as it is').toBe(server);
		el.querySelector<HTMLElement>('#dead')!.click();
		await new Promise((r) => setTimeout(r, 50));
		expect(clicks, 'the click landed on the server button').toEqual([el.querySelector('#dead')]);
		expect(dead_hits(), 'the failed component’s handler ran').toBe(0);
	} finally {
		done();
	}
});

test('a click held while a region woke is replayed once onto the server markup its failed hydrate put back, and runs none of the failed component’s handlers', async () => {
	const { el, server, clicks, failed, done } = dead_click('held');
	try {
		el.querySelector<HTMLElement>('#dead')!.click();
		await failed();
		expect(el.innerHTML, 'the server markup stays as it is').toBe(server);
		expect(clicks, 'replayed once, onto the button on the page').toEqual([
			el.querySelector('#dead')
		]);
		expect(dead_hits(), 'the failed component’s handler ran on the replay').toBe(0);
	} finally {
		done();
	}
});

test('what the visitor wrote in a text area, and a box left half ticked, in a region whose hydrate failed are kept', async () => {
	const { el, failed, done } = dead_click('written');
	try {
		const written = el.querySelector<HTMLTextAreaElement>('#written')!;
		written.value = 'written while it slept';
		el.querySelector<HTMLInputElement>('#mixed')!.indeterminate = true;
		el.querySelector('#dead')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await failed();
		expect(el.querySelector('#written'), 'a copy of the server node').not.toBe(written);
		expect(el.querySelector<HTMLTextAreaElement>('#written')!.value).toBe('written while it slept');
		expect(el.querySelector<HTMLInputElement>('#mixed')!.indeterminate).toBe(true);
	} finally {
		done();
	}
});

test('what the visitor typed, ticked and chose in a region whose hydrate failed is kept, and so is their focus', async () => {
	const { el, failed, done } = dead_click('typed');
	try {
		const typed = el.querySelector<HTMLInputElement>('#typed')!;
		typed.value = 'typed while it slept';
		typed.focus();
		typed.setSelectionRange(2, 5);
		el.querySelector<HTMLInputElement>('#ticked')!.checked = true;
		el.querySelector<HTMLSelectElement>('#chosen')!.value = 'b';
		const chosen = new DataTransfer();
		chosen.items.add(new File(['x'], 'chosen.txt'));
		el.querySelector<HTMLInputElement>('#file')!.files = chosen.files;
		el.querySelector('#dead')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await failed();
		const now = el.querySelector<HTMLInputElement>('#typed')!;
		expect(now.value).toBe('typed while it slept');
		expect(el.querySelector<HTMLInputElement>('#ticked')!.checked).toBe(true);
		expect(el.querySelector<HTMLSelectElement>('#chosen')!.value).toBe('b');
		expect(el.querySelector<HTMLInputElement>('#file')!.files?.[0]?.name).toBe('chosen.txt');
		expect(document.activeElement, 'focus stays in the field').toBe(now);
		expect([now.selectionStart, now.selectionEnd]).toEqual([2, 5]);
	} finally {
		done();
	}
});

test('a region whose hydrate failed keeps its lake’s own nodes once, the content of a shadow root in its markup, and leaves a custom element’s own shadow root to it', async () => {
	document.body.innerHTML = from_b64(inject('lake_throws_page_ssr_b64'));
	const el = document.querySelector<HTMLElement>('ogygia-region[wake="interaction"]')!;
	const lake = el.querySelector('ogygia-region[wake="none"]')!;
	const frozen = lake.querySelector('[data-frozen]')!;
	const shadow = el.querySelector('x-shadow-host')!.attachShadow({ mode: 'open' });
	shadow.innerHTML = '<b>in the shadow</b>';
	const sheet = new CSSStyleSheet();
	shadow.adoptedStyleSheets = [sheet];
	el.querySelector('x-own-shadow')!.attachShadow({ mode: 'open' }).innerHTML = '<b>open</b>';
	const made: Element[] = [];
	if (!customElements.get('x-own-shadow'))
		customElements.define(
			'x-own-shadow',
			class extends HTMLElement {
				constructor() {
					super();
					if (this.shadowRoot) return;
					this.attachShadow({ mode: 'closed' });
					made.push(this);
				}
			}
		);
	const server = el.innerHTML;
	bootDev(realms);
	const wake: string[] = [];
	const stop = observe((_name, _from, to, machine) => {
		if (machine === region_now(el)?.runs[1] && to) wake.push(to.kind);
	});
	try {
		el.querySelector('[data-host]')!.dispatchEvent(
			new PointerEvent('pointerdown', { bubbles: true })
		);
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
		await settled();
	} finally {
		stop();
	}
	expect(el.innerHTML, 'the server markup stays as it is').toBe(server);
	expect(el.querySelector('ogygia-region[wake="none"]'), 'the lake itself').toBe(lake);
	expect([...el.querySelectorAll('[data-frozen]')], 'its content, once').toEqual([frozen]);
	expect(el.querySelector('x-shadow-host')!.shadowRoot?.innerHTML).toBe('<b>in the shadow</b>');
	expect(el.querySelector('x-shadow-host')!.shadowRoot?.adoptedStyleSheets[0]).toBe(sheet);
	expect(made, 'the copy made its own closed shadow root').toContain(
		el.querySelector('x-own-shadow')
	);
	expect(el.querySelector('x-own-shadow')!.shadowRoot, 'and keeps it').toBeNull();
});

test('a region whose hydrate failed keeps the focus in a field of an open shadow root in its markup, and the root’s options', async () => {
	document.body.innerHTML = from_b64(inject('lake_throws_page_ssr_b64'));
	const el = document.querySelector<HTMLElement>('ogygia-region[wake="interaction"]')!;
	const shadow = el
		.querySelector('x-shadow-host')!
		.attachShadow({ mode: 'open', serializable: true, delegatesFocus: true });
	shadow.innerHTML = '<input id="in-shadow" />';
	const field = shadow.querySelector<HTMLInputElement>('#in-shadow')!;
	field.value = 'typed in the shadow';
	field.focus();
	field.setSelectionRange(1, 4);
	bootDev(realms);
	const wake: string[] = [];
	const stop = observe((_name, _from, to, machine) => {
		if (machine === region_now(el)?.runs[1] && to) wake.push(to.kind);
	});
	try {
		el.querySelector('[data-host]')!.dispatchEvent(
			new PointerEvent('pointerdown', { bubbles: true })
		);
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
		await settled();
	} finally {
		stop();
	}
	const root = el.querySelector('x-shadow-host')!.shadowRoot!;
	expect(root.serializable, 'still serializable').toBe(true);
	expect(root.delegatesFocus).toBe(true);
	expect(root.activeElement, 'the focus stays in the field').toBe(field);
	expect([field.selectionStart, field.selectionEnd]).toEqual([1, 4]);
});

test('a region whose hydrate changed a text and an attribute of its server nodes, then threw, puts back the server’s text and attribute', async () => {
	const entry = '/test/browser/fixtures/changes-then-throws-entry.ts';
	document.body.innerHTML = `<ogygia-region wake="interaction" entry="${entry}">${from_b64(inject('changes_then_throws_render_b64'))}</ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	const server = el.innerHTML;
	bootDev(realms);
	const wake: string[] = [];
	const stop = observe((_name, _from, to, machine) => {
		if (machine === region_now(el)?.runs[1] && to) wake.push(to.kind);
	});
	try {
		el.querySelector('#changed')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
		await settled();
	} finally {
		stop();
	}
	expect(said('island_hydrate_failed', entry), 'said once').toBe(1);
	const changed = el.querySelector('#changed')!;
	expect([changed.getAttribute('data-side'), changed.textContent]).toEqual(['server', 'server']);
	expect(el.innerHTML, 'the server markup stays as it is').toBe(server);
});

test('a region whose hydrate set a field’s value, tick and chosen option (in an option group too) as properties, then threw, puts back the server’s, and what the visitor typed', async () => {
	const entry = '/test/browser/fixtures/fields-then-throws-entry.ts';
	document.body.innerHTML = `<ogygia-region wake="interaction" entry="${entry}">${from_b64(inject('fields_then_throws_render_b64'))}</ogygia-region>`;
	const el = document.querySelector<HTMLElement>('ogygia-region')!;
	el.querySelector<HTMLInputElement>('#kept')!.value = 'typed while it slept';
	bootDev(realms);
	const wake: string[] = [];
	const stop = observe((_name, _from, to, machine) => {
		if (machine === region_now(el)?.runs[1] && to) wake.push(to.kind);
	});
	try {
		el.querySelector('#said')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
		await settled();
	} finally {
		stop();
	}
	expect(said('island_hydrate_failed', entry), 'said once').toBe(1);
	expect({
		said: el.querySelector<HTMLInputElement>('#said')!.value,
		kept: el.querySelector<HTMLInputElement>('#kept')!.value,
		ticked: el.querySelector<HTMLInputElement>('#ticked')!.checked,
		chosen: el.querySelector<HTMLSelectElement>('#chosen')!.value,
		grouped: el.querySelector<HTMLSelectElement>('#grouped')!.value
	}).toEqual({
		said: 'server',
		kept: 'typed while it slept',
		ticked: false,
		chosen: 'server',
		grouped: 'server'
	});
});

test('a region whose component changed the region’s own attributes, then threw, gets back the attributes it had as its first attempt’s component code ran', async () => {
	let before: [string, string][] | null = null;
	const { el, wake, stop } = woken('changes-region-then-throws', (code) => {
		if (code !== 'mount') return undefined;
		const region = document.querySelector('ogygia-region')!;
		before ??= [...region.attributes].map((a) => [a.name, a.value]);
		region.setAttribute('data-app', 'the component set it');
		region.setAttribute('wake', 'load');
		throw new Error('the component throws');
	});
	try {
		await expect.poll(() => wake.at(-1), { timeout: 5_000 }).toBe('failed');
		await settled();
	} finally {
		stop();
	}
	expect(before, 'the component’s code ran').not.toBeNull();
	expect([...el.attributes].map((a) => [a.name, a.value])).toEqual(before);
});
