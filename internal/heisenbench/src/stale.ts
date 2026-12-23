/**
 * The gate's verdict from the inventories alone (`unmeasured.ts --ids-only`, and the scoped run's
 * pick of the functions it checks), decided by Heisenbench's own gate rule (./coverage.ts) with every
 * function taken as unmeasured:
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
import type { Exemption, GateResult, SourceInventory } from 'heisenbench/coverage';
import { gate, render_gate } from './coverage.ts';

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

/**
 * The exemptions of the gate's report `g` (Heisenbench `unmeasured`) that name no function: its
 * `exemptions.unmatched` without the ones that name the call or class some function sits in. Heisenbench
 * 0.6 counts a function's own id and place as naming it, never an enclosing one, so an exemption of
 * `flights:0` whose every nested function is measured reads as naming nothing. It names those
 * functions, and is measured now.
 */
export function unmatched_exemptions(
	g: Pick<GateResult, 'exemptions'> & {
		all: SourceInventory['functions'];
	}
): { unmatched: Exemption[]; measured: Exemption[] } {
	const unmatched = ids_gate(
		{ functions: g.all, errors: [] },
		null,
		g.exemptions.unmatched
	).unmatched;
	const left = new Set(unmatched.map((e) => e.id));
	return {
		unmatched,
		measured: [...g.exemptions.measured, ...g.exemptions.unmatched.filter((e) => !left.has(e.id))]
	};
}

/** The gate's report as gate.json holds it: Heisenbench's result and every function with its sources. */
export type GateReport = GateResult & { all: GateResult['new_unmeasured'] };

/**
 * The gate's Markdown for its report `g`, and the exemptions that fail it (they name no function,
 * {@link unmatched_exemptions}). A scoped run (`scoped`) ran only some benches and tests, so it lists
 * neither the functions unmeasured on the base already nor the exemptions no longer needed: what it
 * did not run reads as unmeasured, and what it did as the whole of what is measured. The full run
 * lists both.
 */
export function gate_markdown(
	g: GateReport,
	scoped: boolean
): { md: string; unmatched: Exemption[] } {
	const { unmatched, measured } = unmatched_exemptions(g);
	const md = render_gate({
		...g,
		exemptions: { ...g.exemptions, unmatched, measured: scoped ? [] : measured },
		old_unmeasured: scoped ? [] : g.old_unmeasured
	});
	return { md: `${md}\n`, unmatched };
}
