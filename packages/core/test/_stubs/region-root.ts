/**
 * The region root (src/runtime/RegionRoot.svelte), as a stand-in for the bench runs (the Heisenbench
 * preload hands it to hydrate-core.ts only, with ./svelte-hydrate.ts). The root is a boundary around
 * the region's own component; the stand-in hydrate runs a component as `(target, props)`, so the
 * stand-in root runs the body it wraps the same way, and keeps nothing of the boundary's own work.
 */
type Body = (target: unknown, props: Record<string, unknown>) => unknown;

export default function RegionRoot(
	target: unknown,
	root: { body: Body; props: Record<string, unknown> }
): unknown {
	return root.body(target, root.props);
}
