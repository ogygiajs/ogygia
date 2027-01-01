// WHAT A BAKED HELD ELEMENT IS HANDED BEFORE ITS FIRST EFFECT (#3131, #3175). The element reads what
// the server painted from its own markup, so it is handed only the value the app holds when its first
// effect runs: an interactive value whose module changed meanwhile never starts the served module,
// and a region gone before then is handed nothing.
import { afterAll, beforeAll, afterEach, expect, inject, test, vi } from 'vitest';
import { flushSync, hydrate, unmount, type Component } from 'svelte';
import { from_b64 } from './b64.ts';
import RegionUnderSet from './fixtures/RegionUnderSet.svelte';
import { HYDRATE_CASES, place_setup } from './fixtures/hydrate-cases.ts';
import { REGION_BRAND } from '../../src/region.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import { publish_kit_hydrates } from '../../src/runtime/kit-boot.ts';
import { region_props } from '../_region-settings.ts';

publish_kit_hydrates();

const CASE = 'held baked value on a csr=true page';
const SSR: Record<string, { head: string; body: string }> = JSON.parse(
	from_b64(inject('region_hydrate_cases_b64'))
);

const lived: Array<{ html?: string; module?: string }> = [];
let proto: { applyLive?: unknown } | null = null;
beforeAll(() => {
	if (!customElements.get('ogygia-region'))
		customElements.define('ogygia-region', class extends HTMLElement {});
	proto = customElements.get('ogygia-region')!.prototype as { applyLive?: unknown };
	Object.defineProperty(proto, 'applyLive', {
		configurable: true,
		value(v: { html?: string; module?: string }) {
			lived.push(v);
		}
	});
});
afterAll(() => {
	if (proto) delete proto.applyLive;
});
afterEach(() => {
	runtime_session.kit_page = undefined;
	document.body.innerHTML = '';
	lived.length = 0;
	vi.restoreAllMocks();
});

/** The case's server HTML, hydrated with its own regions; `before` runs before the first effects. */
function hydrate_case(
	name: string,
	before: (app: { set(next: Record<string, unknown>[]): void }) => void
) {
	const [, regions, place] = HYDRATE_CASES.find(([n]) => n === name)!;
	runtime_session.kit_page = true;
	const target = document.body.appendChild(document.createElement('div'));
	target.innerHTML = SSR[name].body;
	const app = hydrate(RegionUnderSet as unknown as Component<Record<string, unknown>>, {
		target,
		props: { setup: place_setup(place), regions: regions() }
	}) as { set(next: Record<string, unknown>[]): void };
	before(app);
	flushSync();
	return app;
}

test('an interactive baked held value whose module changes before its first effect hands only the new module', async () => {
	const app = hydrate_case('held baked interactive value on a csr=true page', (app) =>
		app.set([
			region_props({
				of: {
					[REGION_BRAND]: true,
					kind: 'deferred',
					id: 'held-a',
					props: { h: 1 },
					url: '/__ogygia__?id=held-a',
					module: '/islands/other.js',
					hydrate: 'load',
					html: '<b>other</b>'
				},
				__baked: true
			})
		])
	);
	expect(lived.map((v) => v.module)).toEqual(['/islands/other.js']);
	await unmount(app);
});

test('a baked held region removed before its first effect hands no value', async () => {
	const app = hydrate_case(CASE, (app) => app.set([]));
	expect(lived).toEqual([]);
	await unmount(app);
});
