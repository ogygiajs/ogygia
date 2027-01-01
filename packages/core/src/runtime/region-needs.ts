/**
 * WHAT A REGION NEEDS BEFORE ITS CODE RUNS: the server says it on the region (`needs`, a list of
 * tokens, as `rel` is), from what the build knows of the region's code; the runtime waits for each
 * before it imports the region's module, as it waits for the region's wake. The one need today is
 * `env`: the code imports Kit's public env, which must be loaded first on a page Kit never starts
 * (KIT-PUBLIC-ENV, ./env-need.ts). A token no loader is provided for is no wait.
 *
 * What markup can do with it is only ask for a wait: every value a need loads comes from a URL the
 * runtime makes itself.
 *
 * @packageDocumentation
 */
import { lru } from '@ogygia/machine';
import { resolved_urls } from './resolved-url.ts';

/** The region attribute that lists its needs. */
export const NEEDS_ATTR = 'needs';
/** The need of a region whose code imports Kit's public env. */
export const NEED_ENV = 'env';

const needs = lru<string, string>({ name: 'entry needs', max: 10_000 });

function absolute(url: string, base?: string): string {
	return resolved_urls.resolve(url, base ?? location.href)?.href ?? url;
}

/** Remember what an entry needs (`value`: its region's `needs`). `base`: the document the region was
 *  read from. A region that lists none leaves what another one said. */
export function note_entry_needs(
	entry: string | null | undefined,
	value: string | null | undefined,
	base?: string
): void {
	if (entry && value) needs.set(absolute(entry, base), value);
}

/** A need's loader, once its chunk came: `ready` settles when the need is met for `entry` (`base`:
 *  the document the region was read from). It never rejects. */
export interface NeedLoader {
	ready(entry: string, base?: string): Promise<void>;
}

const loaders = lru<string, () => Promise<NeedLoader>>({ name: 'need loaders', max: 64 });

/** How the runtime meets the need `token`: `load` imports its loader's chunk. The boot names each
 *  one (./boot-link.ts), so a server build that reaches this module never reaches a loader, nor the
 *  boot modules a loader imports. */
export function provide_need(token: string, load: () => Promise<NeedLoader>): void {
	loaders.set(token, load);
}

/** What to wait for before `entry`'s module runs, or null when it needs nothing. Never rejects. */
export function needs_met(entry: string, base?: string): Promise<void> | null {
	const value = needs.size ? needs.get(absolute(entry, base)) : undefined;
	if (!value) return null;
	const waits: Promise<void>[] = [];
	for (const token of value.split(/\s+/)) {
		const load = loaders.get(token);
		if (load)
			waits.push(
				// oxlint-disable-next-line ogygia/no-silent-failures -- the loader's chunk did not come: the module runs, and what it reads says what it missed itself (Kit's env module: kit_env_missing)
				load().then(
					(loader) => loader.ready(entry, base),
					() => undefined
				)
			);
	}
	return waits.length ? Promise.all(waits).then(() => undefined) : null;
}

/** Test seam: forget every need read. */
export function reset_entry_needs(): void {
	needs.clear();
}
