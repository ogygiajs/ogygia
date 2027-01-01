/**
 * WHAT A REGION NEEDS BEFORE ITS CODE RUNS, the server's half (the browser's: runtime/region-needs.ts):
 * the tokens of its `needs` attribute, from what the build knows of the region's code. `env`: its
 * code imports Kit's public env (the island's client chunk closure holds Kit's patched env module;
 * fail-open in dev and for an entry the build never saw), on a Kit ogygia reads env from
 * (KIT-PUBLIC-ENV). It never says a value: the runtime loads each need from a URL of its own.
 *
 * @packageDocumentation
 */
import { kit_env_url, region_reads_env } from 'ogygia:server';

/** The `needs` of a region whose code is `entry`, or undefined for none. */
export function region_needs(entry: string): string | undefined {
	return entry && kit_env_url() !== null && region_reads_env(entry) ? 'env' : undefined;
}

/** Where this app's Kit serves `env.js`, when ogygia reads env from it: what a page preloads for a
 *  region that needs env and wakes at load, so it is fetched beside the page, as Kit's own
 *  prerendered page preloads it. */
export function env_preload_href(): string | null {
	return kit_env_url();
}
