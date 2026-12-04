// How many times the click handler of a component whose hydrate failed ran (it never should: the
// markup put back is not the nodes its hydrate walked). Shared through the page, as each
// `?name` of `dead-click-entry.ts` is its own module instance.
type Hits = { __og_dead_hits?: number };

/** The failed component's click handler. */
export function dead_hit(): void {
	const g = globalThis as Hits;
	g.__og_dead_hits = (g.__og_dead_hits ?? 0) + 1;
}

/** How many times it ran since {@link dead_hits_reset}. */
export function dead_hits(): number {
	return (globalThis as Hits).__og_dead_hits ?? 0;
}

export function dead_hits_reset(): void {
	(globalThis as Hits).__og_dead_hits = 0;
}
