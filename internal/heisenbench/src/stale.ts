/**
 * The gate's verdict from the inventories alone (`unmeasured.ts --ids-only`, and the scoped run's
 * pick of the functions it checks), decided by Heisenbench's own gate rule (`gate` from
 * `heisenbench/coverage`) with every function taken as unmeasured:
 *
 * - `new_unmeasured`: the functions the base does not have and no exemption names, what the full
 *   gate fails on unless a bench or a replayable test measures them;
 * - `unmatched`: the exemptions in internal/heisenbench/unmeasured.json that name no function any
 *   more (renamed, moved, deleted). One excuses nothing, and left in place they pile up, so the
 *   gate fails on them. An id names a function by its own id or its place (the id without shape
 *   hashes and order suffixes), never by its file alone;
 * - `unknown`: the exemptions in a file Heisenbench could not read, which the gate cannot judge.
 *
 * Two exemptions with one id throw (Heisenbench's rule).
 */
import { gate, type Exemption, type SourceInventory } from 'heisenbench/coverage';

export type { Exemption };

/** The gate on `inventory` (Heisenbench `inventory`'s output) against `base`'s ids (null: no base,
 *  so nothing is new), every function taken as unmeasured. */
export function ids_gate(
	inventory: SourceInventory,
	base: { functions: readonly { id: string }[] } | null,
	exempt: readonly Exemption[]
): {
	new_unmeasured: { id: string }[];
	unmatched: Exemption[];
	unknown: (Exemption & { file: string })[];
} {
	const unmeasured = inventory.functions.map((f) => ({
		...f,
		sources: [],
		reason: 'never ran' as const,
		test_calls: 0
	}));
	const g = gate(unmeasured, base ? new Set(base.functions.map((f) => f.id)) : null, exempt, {
		inventory_errors: inventory.errors
	});
	return {
		new_unmeasured: g.new_unmeasured,
		unmatched: g.exemptions.unmatched,
		unknown: g.exemptions.unknown
	};
}
