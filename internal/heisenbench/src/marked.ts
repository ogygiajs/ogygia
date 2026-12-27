/**
 * The gate's inventory without the functions that run only while an anumana `bug('…')` mark is on
 * (internal/sim/src/marked-only.ts): the build strips each mark to false, so such a function ships
 * nowhere and no bench or test could be asked to measure it.
 */
import type { SourceInventory } from 'heisenbench/coverage';
import { marked_spans } from '../../sim/src/marked-only.ts';

/** `inventory` without each function that starts inside code a mark guards. `source_of` is a
 *  module's text as the inventory read it, null for one it cannot give. */
export function without_marked(
	inventory: SourceInventory,
	source_of: (module: string) => string | null
): SourceInventory {
	const spans = new Map<
		string,
		{ at: (line: number, col: number) => number; dead: ReturnType<typeof marked_spans> }
	>();
	for (const { module } of inventory.functions) {
		if (spans.has(module)) continue;
		const source = source_of(module);
		const dead = source === null ? [] : marked_spans(module, source);
		const starts = [0];
		if (dead.length && source !== null)
			for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
		spans.set(module, { dead, at: (line, col) => (starts[line - 1] ?? 0) + col });
	}
	return {
		...inventory,
		functions: inventory.functions.filter((f) => {
			const { dead, at } = spans.get(f.module)!;
			const where = at(f.line, f.col ?? 0);
			return !dead.some((d) => d.start <= where && where < d.end);
		})
	};
}
