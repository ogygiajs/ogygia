/**
 * Content-addressed fence cache, on ogygia's {@link RegionStore} (`fences` namespace): each
 * highlighted code block persists across dev restarts and builds. Its address hashes every input
 * that shapes the output, so a changed input is a different address and nothing is invalidated.
 */
import { __set_build_cache_root } from '@ogygia/compiler';
import type { HighlightConfig } from 'mdsvex/highlight';
import { RegionStore } from '../region-store.ts';

/** A fence as mdsvex's highlighter hands it back. */
export type HighlightedBlock = NonNullable<ReturnType<HighlightConfig['block']>>;

const store = new RegionStore<HighlightedBlock>('fences');

/** Test hook: point the whole build cache at a directory (or `null` to disable, `undefined` to
 *  re-probe). */
export function __set_fence_cache_dir(d: string | null | undefined): void {
	__set_build_cache_root(d);
}

/** A stable address from the parts that shape a fence's output. */
export function fence_key(parts: ReadonlyArray<string>): string {
	return store.key(parts);
}

export function fence_cache_get(key: string): HighlightedBlock | null {
	return store.get(key);
}

export function fence_cache_set(key: string, block: HighlightedBlock): void {
	store.set(key, block);
}
