// A BAKED HELD VALUE THAT DIFFERS BETWEEN THE SERVER RENDER AND THE FIRST CLIENT RENDER (#3175). The
// page shows the HTML of the value the server rendered. The client's first render can hold another
// value (client-only or non-deterministic input), and that value is what its first tick carries. The
// element shows the server's HTML, so what it records as shown must be the server's value, read from
// the markup the server wrote, not the client's value: recording the client value's order over the
// server's HTML leaves the server's HTML on the page for good.
import { afterEach, beforeAll, expect, inject, test } from 'vitest';
import { flushSync, hydrate, unmount, type Component } from 'svelte';
import { from_b64 } from './b64.ts';
import RegionUnderSet from './fixtures/RegionUnderSet.svelte';
import { HYDRATE_CASES, place_setup } from './fixtures/hydrate-cases.ts';
import { REGION_BRAND } from '../../src/region.ts';
import { frameAddress, mark_written } from '../../src/frame.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import { publish_kit_hydrates } from '../../src/runtime/kit-boot.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset, stamp, write } from '../_frames.ts';
import { region_props } from '../_region-settings.ts';

publish_kit_hydrates();

const CASE = 'held baked value on a csr=true page';
const SSR: Record<string, { head: string; body: string }> = JSON.parse(
	from_b64(inject('region_hydrate_cases_b64'))
);

beforeAll(() => bootDev());
afterEach(() => {
	runtime_session.kit_page = undefined;
	document.body.innerHTML = '';
	_reset();
});

/** A held value at `url`, decoded as the browser decodes one: its HTML written to the store. */
function decoded(url: string, html: string): Record<PropertyKey, unknown> {
	const value = {
		[REGION_BRAND]: true,
		kind: 'deferred',
		id: 'held-a',
		props: { h: 1 },
		url,
		module: '',
		html
	};
	const order = { v: stamp() };
	write({ a: frameAddress(url), ...order, html });
	mark_written(value, order);
	return value;
}

type App = { set(next: Record<string, unknown>[]): void };

/** The case's server HTML, hydrated with `value` as the client's first render holds it; `before`
 *  runs after the render and before its first effects. */
function hydrate_with(value: Record<PropertyKey, unknown>, before?: (app: App) => void) {
	const [, , place] = HYDRATE_CASES.find(([name]) => name === CASE)!;
	runtime_session.kit_page = true;
	const target = document.body.appendChild(document.createElement('div'));
	target.innerHTML = SSR[CASE].body;
	const served = target.querySelector('ogygia-region')!;
	const app = hydrate(RegionUnderSet as unknown as Component<Record<string, unknown>>, {
		target,
		props: { setup: place_setup(place), regions: [region_props({ of: value, __baked: true })] }
	}) as App;
	before?.(app);
	flushSync();
	return { app, served };
}

test('a baked held value that is another call on the client than on the server shows the client’s value once hydrated', async () => {
	const { app, served } = hydrate_with(decoded('/__ogygia__?id=held-b', '<b>client</b>'));
	await expect.poll(() => served.innerHTML, { timeout: 2_000 }).toBe('<b>client</b>');
	await unmount(app);
});

test('a baked held value that is the one the server rendered keeps the server’s nodes once hydrated', async () => {
	let lives = 0;
	const count = () => lives++;
	document.addEventListener('ogygia:live', count);
	const { app, served } = hydrate_with(decoded('/__ogygia__?id=held-a', '<b>baked</b>'));
	const node = served.firstElementChild;
	await expect.poll(() => served.hasAttribute('data-hydrated'), { timeout: 2_000 }).toBe(true);
	await new Promise((r) => setTimeout(r, 50));
	expect(served.firstElementChild, 'the server’s nodes, not a repaint').toBe(node);
	expect(lives, 'one ogygia:live').toBe(1);
	document.removeEventListener('ogygia:live', count);
	await unmount(app);
});

test('a baked held value that changes at its own call before its first effect shows the new value', async () => {
	const { app, served } = hydrate_with(decoded('/__ogygia__?id=held-a', '<b>baked</b>'), (app) =>
		app.set([region_props({ of: decoded('/__ogygia__?id=held-a', '<b>new</b>'), __baked: true })])
	);
	await expect.poll(() => served.innerHTML, { timeout: 2_000 }).toBe('<b>new</b>');
	await unmount(app);
});
