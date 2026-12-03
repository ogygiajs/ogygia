/**
 * A counterexample in plain words: each step the checker took, named by its action, with the
 * variables it changed (the first step lists them all).
 */
import type { Checked } from './checker.ts';

/** "ObserverHearsAndMoves" and "Go_idle_fetching" as words. */
export function words(action: string): string {
	return action
		.replace(/_/g, ' ')
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.toLowerCase();
}

/** The steps of a counterexample, one numbered step each. */
export function steps(checked: Checked): string[] {
	const trace = checked.result.trace ?? [];
	const out: string[] = [];
	let before: readonly string[] | null = null;
	for (let i = 0; i < trace.length; i++) {
		const step = trace[i]!;
		const name = step.action === null ? 'it starts' : words(step.action.name);
		out.push(`${i + 1}. ${name.charAt(0).toUpperCase()}${name.slice(1)}.`);
		for (let v = 0; v < checked.vars.length; v++) {
			const now = step.state[v]!;
			if (before === null) out.push(`     ${checked.vars[v]} = ${now}`);
			else if (before[v] !== now)
				out.push(`     ${checked.vars[v]}: ${before[v]}\n       -> ${now}`);
		}
		before = step.state;
	}
	const loop = checked.result.loopTo;
	if (loop !== undefined)
		out.push(
			loop < 0
				? 'Then nothing more happens, for ever.'
				: `Then it goes back to step ${loop + 1}, and round again for ever.`
		);
	return out;
}
