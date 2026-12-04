// regionMount's event (runtime/region-hooks.ts): the region, its entry, and the files it runs from,
// each as a full URL. A `src` no URL parser takes is no script of the page: the event names the entry
// alone, and the mount is still told.
import { afterEach, expect, test } from 'vitest';
import { rootLife } from '@ogygia/machine';
import { client_region_mount } from '../../src/runtime/region-hooks.ts';
import type { RegionMountEvent, RegionUnmountEvent } from '../../src/contract/runtime-hooks.ts';
import { hear, hear_none } from '../_hooks.ts';

afterEach(() => hear_none());

const region = (attrs: Record<string, string>) => {
	const el = document.createElement('ogygia-region');
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	return el;
};

test('a mount names the region’s entry and its own file, as full URLs', () => {
	const heard: RegionMountEvent[] = [];
	hear({ regionMount: (e) => void heard.push(e) });
	const el = region({ entry: '/src/a.svelte', src: '/_app/immutable/og-region.a.js' });
	client_region_mount(el, rootLife());
	expect(heard).toEqual([
		{
			el,
			entry: '/src/a.svelte',
			urls: [
				new URL('/src/a.svelte', document.baseURI).href,
				new URL('/_app/immutable/og-region.a.js', document.baseURI).href
			]
		}
	]);
});

test('a file no URL parser takes is left out, and the mount is still told', () => {
	const heard: RegionMountEvent[] = [];
	hear({ regionMount: (e) => void heard.push(e) });
	client_region_mount(region({ entry: '/src/a.svelte', src: 'http://[' }), rootLife());
	expect(heard.map((e) => e.urls)).toEqual([[new URL('/src/a.svelte', document.baseURI).href]]);
});

test('a region with no entry, or no realm hearing, tells nothing', () => {
	const heard: RegionMountEvent[] = [];
	hear({ regionMount: (e) => void heard.push(e) });
	client_region_mount(region({}), rootLife());
	hear_none();
	client_region_mount(region({ entry: '/src/a.svelte' }), rootLife());
	expect(heard).toEqual([]);
});

test('the unmount a mount owes is told once, naming the entry its mount named, as what owes it or its owner closes', () => {
	const heard: Array<RegionMountEvent | RegionUnmountEvent> = [];
	hear({ regionMount: (e) => void heard.push(e), regionUnmount: (e) => void heard.push(e) });
	const life = rootLife();
	const el = region({ entry: '/src/a.svelte' });
	const owed = client_region_mount(el, life)!;
	el.setAttribute('entry', '/src/b.svelte');
	owed.close();
	owed.close();
	const other = region({ entry: '/src/c.svelte' });
	client_region_mount(other, life);
	life.close();
	expect(heard.map((e) => ('urls' in e ? `mount ${e.entry}` : `unmount ${e.entry}`))).toEqual([
		'mount /src/a.svelte',
		'unmount /src/a.svelte',
		'mount /src/c.svelte',
		'unmount /src/c.svelte'
	]);
	expect(client_region_mount(region({}), rootLife()), 'no entry: nothing owed').toBeNull();
});
