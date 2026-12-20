import { expect, it } from 'vitest';
import { profiler_maps_plugins } from '../src/build/maps-plugin.ts';
import { dev_close_order } from './hook-order.ts';

it("on dev server close, the maps plugin's closeBundle starts only once an earlier closeBundle is over", async () => {
	const [maps] = profiler_maps_plugins();
	expect(await dev_close_order(maps!)).toEqual(['other starts', 'other over', 'ours starts']);
});
