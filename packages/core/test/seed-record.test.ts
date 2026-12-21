/**
 * SEED ONLY WHEN READ — Region.svelte always records the page snapshot (the handle needs it for the
 * postrender verdict and server-side page reads) but ASKS for the client seed (`seed: true`) only for a
 * region whose client code reads `$page` (`islandReadsPage(entry)`, the build's chunk-closure
 * answer; fail-open when unknown). A page whose islands take everything as props asks for nothing,
 * so the handle ships no `application/ogygia-page` seed at all.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import Region from '../src/Region.svelte';
import Tiny from './_fixtures/Tiny.svelte';
import { set_page_recorder } from '../src/page-seed-registry.ts';
import { set_reads_page, set_island_remotes, set_page_keys } from './_stubs/server.region-deps.ts';
import { region as make_region } from '../src/region.ts';
import { region_props } from './_region-settings.ts';

// `render()`'s body is a LAZY getter — the component runs on first read, so every render here reads it.

const region = Region as unknown as Component<Record<string, unknown>>;
const rendered = (props: Record<string, unknown>) => render(region, { props }).body;

let records: Array<{
	snap: unknown;
	seed: import('../src/server/seed-shape.ts').SeedAsk;
	remotes: readonly string[] | null;
}>;
beforeEach(() => {
	records = [];
	set_page_recorder((snap, seed, remotes) => records.push({ snap, seed, remotes }));
});
afterEach(() => {
	set_page_recorder(null);
	set_reads_page(true);
	set_island_remotes(null);
	set_page_keys(null);
});

const island = (extra: Record<string, unknown> = {}) =>
	region_props({
		__mode: 'island',
		__entry: '/islands/tiny.js',
		__component: Tiny,
		__props: { n: 1 },
		load: true,
		...extra
	});
const hole = (extra: Record<string, unknown> = {}) =>
	region_props({
		__mode: 'server',
		__entry: 'hole-1',
		__component: Tiny,
		__props: {},
		__defer: 'load',
		...extra
	});
const seeds = () => records.map((r) => r.seed);

describe('page snapshot recording', () => {
	it('an island whose closure reads $page → snapshot recorded AND the seed asked for', () => {
		set_reads_page(true);
		rendered(island());
		expect(seeds()).toEqual(['all']);
		expect(records[0].snap).toMatchObject({ status: 200 });
		expect(records[0].snap).toHaveProperty('data');
	});

	it('an island whose closure never reads $page → snapshot still recorded, seed NOT asked for', () => {
		set_reads_page(false);
		rendered(island());
		expect(seeds()).toEqual([false]);
		expect(records[0].snap).toHaveProperty('data'); // the postrender verdict still sees the load data
	});

	it('the same rule for visible / interaction islands (the wake does not matter)', () => {
		set_reads_page(false);
		rendered(island({ load: undefined, visible: true }));
		rendered(island({ load: undefined, interaction: true }));
		expect(seeds()).toEqual([false, false]);
		set_reads_page(true);
		rendered(island({ load: undefined, visible: true }));
		expect(seeds()).toEqual([false, false, 'all']);
	});

	it('a server island that hydrates follows its client module; a static hole never asks', () => {
		set_reads_page(true);
		rendered(hole()); // static hole: no client, no reader
		rendered(hole({ __hydrate: 'load', __module: '/islands/hole.js' }));
		set_reads_page(false);
		rendered(hole({ __hydrate: 'load', __module: '/islands/hole.js' }));
		expect(seeds()).toEqual([false, 'all', false]);
	});

	it('a lake and a plain inline held region never ask (no client at all)', () => {
		set_reads_page(true);
		rendered(region_props({ __mode: 'lake', __entry: '/lake.js' }));
		rendered({ of: make_region(Tiny as never, {}) });
		expect(seeds().some(Boolean)).toBe(false);
	});

	// SEED SHAPING: the ask carries the KEYS the build pinned for the entry; `null` (unpinned) → all.
	it('an island whose closure reads pinned keys asks for exactly those', () => {
		set_reads_page(true);
		set_page_keys(['_locale', 'user']);
		rendered(island());
		expect(seeds()).toEqual([['_locale', 'user']]);
		set_page_keys(null);
		rendered(island());
		expect(seeds()).toEqual([['_locale', 'user'], 'all']);
		set_page_keys([]); // reads only url / params: an empty ask still ships the seed, data empty
		rendered(island());
		expect(seeds()).toEqual([['_locale', 'user'], 'all', []]);
	});

	it('a promise `of` (module unknown until it resolves) asks — fail-open', () => {
		set_reads_page(false);
		rendered({ of: new Promise(() => {}), placeholder: undefined });
		expect(seeds()).toEqual(['all']);
	});
});

// REMOTE SEED ONLY WHEN REACHABLE — the same record carries which remote modules (Kit id-hashes)
// this region's client code can call (`islandRemotes(entry)`, the build's chunk-closure answer).
// `[]` = none, `null` = "may call anything" (fail-open). The handle unions the records and seeds an
// SSR-resolved remote only when some region can reach it.
describe('callable-remotes recording', () => {
	const remotes = () => records.map((r) => r.remotes);

	it('an island records the build’s list for its entry', () => {
		set_island_remotes(['bjveep', '1rczqrp']);
		rendered(island());
		expect(remotes()).toEqual([['bjveep', '1rczqrp']]);
	});

	it('an island whose closure imports no remote records [] — not null', () => {
		set_island_remotes([]);
		rendered(island());
		expect(remotes()).toEqual([[]]);
	});

	it('an entry the build does not know (foreign fragment, dev) records null — fail-open', () => {
		set_island_remotes(null);
		rendered(island());
		expect(remotes()).toEqual([null]);
	});

	it('a lake, a static hole and a plain inline held region record [] (no client at all)', () => {
		set_island_remotes(['bjveep']); // whatever the build would say — these have no entry to ask for
		rendered(region_props({ __mode: 'lake', __entry: '/lake.js' }));
		rendered(hole());
		rendered({ of: make_region(Tiny as never, {}) });
		expect(remotes()).toEqual([[], [], []]);
	});

	it('a server island that hydrates follows its client module', () => {
		set_island_remotes(['bjveep']);
		rendered(hole({ __hydrate: 'load', __module: '/islands/hole.js' }));
		expect(remotes()).toEqual([['bjveep']]);
	});

	it('a promise `of` (module unknown until it resolves) records null — fail-open', () => {
		set_island_remotes([]);
		rendered({ of: new Promise(() => {}), placeholder: undefined });
		expect(remotes()).toEqual([null]);
	});

	it('the wake does not matter (visible / interaction record the same list)', () => {
		set_island_remotes(['bjveep']);
		rendered(island({ load: undefined, visible: true }));
		rendered(island({ load: undefined, interaction: true }));
		expect(remotes()).toEqual([['bjveep'], ['bjveep']]);
	});
});
