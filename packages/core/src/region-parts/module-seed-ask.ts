import { region_page_keys, region_reads_page } from '#region-server';
import type { SeedAsk } from '../server/seed-shape.ts';

/** The page keys the island at `module` reads, `'all'` when they are unknown, `false` when it reads
 *  none (`''`: no island). */
export function module_seed_ask(module: string): SeedAsk {
	return module && region_reads_page(module) ? (region_page_keys(module) ?? 'all') : false;
}
