/**
 * `@ogygia/postrender`: one page store from origin to edge (spec §3). This entry holds the types
 * and the pieces that need no request model: the in-process backends, `defineBackend`,
 * `defineEdge` and the tag vocabulary's types.
 *
 * @packageDocumentation
 */
export type {
	Backend,
	BackendCaps,
	Bus,
	EdgeCaps,
	EdgeCheck,
	EdgeFreshness,
	EdgeGrant,
	EdgeProof,
	EdgeProven,
	EdgeTarget,
	Freshness,
	KvOp,
	Life,
	LogCaps,
	MetaStore,
	PageEntry,
	ParsedLine,
	VaryEntry
} from './types.ts';
export { defineBackend } from './backends/define.ts';
export { memory } from './backends/memory.ts';
export { tiered } from './backends/tiered.ts';
export { defineEdge } from './define-edge.ts';
