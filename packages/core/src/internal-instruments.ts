/**
 * The runtime's measurement internals the devtools dock, the profiler and the insights engine read
 * (`@ogygia/devtools`, `@ogygia/insights`): the props sidecar, the page seeds, render-blocking, the
 * islands' own cost, the tools' own fetches, the page-defer keys, the island graph, unscoped-css,
 * the devtools and testing switch cookies, the restorer's log and the compiler's hydration hazards.
 *
 * **Not a public API** — do not import from app code.
 *
 * @packageDocumentation
 * @internal
 */
export {
	attr_changes,
	without_comments,
	without_runtime_marks,
	type AttrChange
} from './contract/markup-text.ts';
export { encode_parts, hole_copy_of, id64 } from './contract/hash.ts';
import { drawn_box as box_of, type Box } from './runtime/region-box.ts';
import { REACH } from './runtime/region-reach.ts';
export type { Box };

/** Where `el` draws, in viewport pixels, read as the viewport watch reads a region
 *  (./runtime/region-box.ts). `depth` 0: its own box only. */
export function drawn_box(el: Element, depth?: number): Box | null {
	if (depth !== 0) return box_of(el, REACH, depth);
	const own = el.getBoundingClientRect();
	return own.width > 0 || own.height > 0 ? own : null;
}
export {
	DEVTOOLS_COOKIE,
	DEVTOOLS_ON,
	DEVTOOLS_PARAM,
	TESTING_COOKIE,
	TESTING_LEAN,
	TESTING_PARAM,
	devtools_switched_on,
	switch_in_url,
	testing_lean,
	without_switch,
	write_switch
} from './contract/switch.ts';
export {
	hydration_hazards,
	hazard_fix,
	hazard_words,
	type IslandHazard
} from './contract/hydration-hazards.ts';
export { OWN_PACKAGE_NAMES } from './contract/own-package.ts';
export type { BarrelLeftReason, IslandBarrel } from './contract/barrels.ts';
export type { ChunkBarrel } from './contract/virtual-modules.ts';
export type { DevtoolsEvent } from './contract/events.ts';
export { metered } from './runtime/own-cost.ts';
export { props_sidecar_of } from './runtime/sidecar.ts';
export { import_again } from './runtime/import-again.ts';
export { download } from './policies.ts';
export { PAGE_SEED_SELECTOR } from './page-seed-selector.ts';
export { restore_log } from './page-globals.ts';
export { paint_blocker } from './runtime/render-blocking.ts';
export type { RegionRefusal } from './runtime/region-endpoint-url.ts';
export { charge, own_cost } from './runtime/own-cost.ts';
export { nearest_attr } from './runtime/nearest-attr.ts';
export { REGION_RENDER_CONCURRENCY } from './runtime/concurrency.ts';
export { tool_fetch, tool_made } from './tool-fetches.ts';
export { PAGE_DEFER_KEY, PAGE_DEFER_GLOBAL, PAGE_DEFER_REGISTRY_KEY } from './page-defer.ts';
export { decode_island_graph } from './island-graph-read.ts';
// the page markup's vocabulary (a shipped module's use of a marker constant becomes its literal)
export * from './wire-markup.ts';
export {
	find_unscoped,
	unscoped_finding,
	unscoped_marker,
	type UnscopedStyles
} from './contract/unscoped-css.ts';
