// A HELD REGION'S WAKE BELONGS TO THE TICK THAT STARTED IT (#2646). A tick of another module that
// comes while the last tick's island still loads (its code on the way, or waiting for the network)
// takes the region over: the old wake ends, its `regionMount` is answered by its `regionUnmount` at
// once, and only the new tick's island mounts, with its props, on its HTML. A wake that let a later
// tick's state stand for its own mounted the old module on the new tick, and a wake that started
// over told a second `regionMount` with the first never unmounted.
import { afterEach, beforeEach, expect, inject, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { observe } from '@ogygia/machine';
import { it_with_network_routes, PLAYWRIGHT } from './_browsers.ts';
import { from_b64 } from './b64.ts';
import { hear_none, subscribe_realms } from '../_hooks.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';
import { rig_gate, rig_on_call } from './fixtures/rig-hooks.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		drop_downloads(path: string, times: number): Promise<void>;
		keep_downloads(path: string): Promise<void>;
	}
}

const OFFLINE_A = '/fixtures/online-retry-held-replaced.ts';
const LABEL = '/test/browser/fixtures/Label.svelte';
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
const hook =
	(name: string) =>
	(e: { entry?: string }): void =>
		void told.push(`${name} ${e.entry}`);
const realms = [
	{
		name: 'test',
		client: {
			hooks: { regionMount: hook('regionMount'), regionUnmount: hook('regionUnmount') }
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
	vi.spyOn(console, 'error').mockImplementation(() => {});
	stop = observe((name, from, to) => {
		if ((name === 'wake' || name === 'live-region') && to)
			moves.push(`${name} ${from.kind} -> ${to.kind}`);
	});
});
afterEach(async () => {
	stop();
	rig_on_call(null);
	vi.restoreAllMocks();
	hear_none();
	delete (navigator as unknown as Record<string, unknown>).onLine;
	document.body.innerHTML = '';
	_reset();
	if (PLAYWRIGHT) await commands.keep_downloads(OFFLINE_A);
});

const settled = () => new Promise((r) => setTimeout(r, 300));
const label = (text: string) => from_b64(inject('label_render_b64')).replace('one', text);
const shown = (el: Element) => el.querySelector('[data-testid="label"]')?.textContent;

function region(): LiveRegion {
	const el = document.createElement('ogygia-region') as LiveRegion;
	el.setAttribute('live', '');
	document.body.append(el);
	bootDev(realms);
	return el;
}

/** The hooks told alternate, mount then unmount, each unmount naming its mount's entry. */
function alternate(): void {
	for (let i = 0; i < told.length; i++) {
		const [hook, entry] = told[i]!.split(' ');
		expect(hook, `hook ${i} of ${told.join(', ')}`).toBe(
			i % 2 === 0 ? 'regionMount' : 'regionUnmount'
		);
		if (i % 2 === 1) expect(entry).toBe(told[i - 1]!.split(' ')[1]);
	}
}

it_with_network_routes(
	"a tick of another module while the last tick's code is still on the way: only the new island mounts, with its props, and the hooks alternate",
	async () => {
		const a = '/test/browser/fixtures/rig-entry.ts?held-replaced-a';
		const el = region();
		// tick A: its code waits on its gate
		const first = el.applyLive({
			id: 'held-replaced',
			module: a,
			props: {},
			html: from_b64(inject('rig_render_b64')),
			hydrate: 'load'
		});
		await expect.poll(() => moves.includes('wake armed -> waking')).toBe(true);
		// tick B, another module; A's code lands as B comes in
		const second = el.applyLive({
			id: 'held-replaced',
			module: LABEL,
			props: { text: 'b' },
			html: label('b'),
			hydrate: 'load'
		});
		rig_gate('held-replaced-a').resolve();
		await Promise.all([first, second]);
		await expect.poll(() => el.hasAttribute('data-hydrated'), { timeout: 10_000 }).toBe(true);
		await settled();
		expect(el.getAttribute('entry')).toBe(LABEL);
		expect(shown(el), "B's HTML, with B's props").toBe('b');
		expect(told.filter((t) => t.startsWith('regionMount')).at(-1)).toBe(`regionMount ${LABEL}`);
		expect(told.filter((t) => t.includes(a) && t.startsWith('regionMount')).length).toBe(
			told.filter((t) => t.includes(a) && t.startsWith('regionUnmount')).length
		);
		alternate();
		expect(moves.at(-1)).toBe('wake waking -> awake');
	}
);

it_with_network_routes(
	"a tick of another module while the last tick's island waits for the network, the network back as it comes: only the new island mounts, and the hooks alternate",
	async () => {
		await commands.drop_downloads(OFFLINE_A, 2);
		online = false;
		const el = region();
		const a = `/test/browser${OFFLINE_A}`;
		await el.applyLive({
			id: 'held-offline-replaced',
			module: a,
			props: { text: 'a' },
			html: label('a'),
			hydrate: 'load'
		});
		await expect
			.poll(() => moves.includes('wake waking -> offline'), { timeout: 10_000 })
			.toBe(true);
		const second = el.applyLive({
			id: 'held-offline-replaced',
			module: LABEL,
			props: { text: 'b' },
			html: label('b'),
			hydrate: 'load'
		});
		online = true;
		window.dispatchEvent(new Event('online'));
		await second;
		await expect.poll(() => el.hasAttribute('data-hydrated'), { timeout: 10_000 }).toBe(true);
		await settled();
		expect(el.getAttribute('entry')).toBe(LABEL);
		expect(shown(el)).toBe('b');
		expect(told.filter((t) => t.startsWith('regionMount')).at(-1)).toBe(`regionMount ${LABEL}`);
		alternate();
		el.remove();
		await settled();
		alternate();
		expect(told.length % 2, 'every mount answered once it left').toBe(0);
	}
);
