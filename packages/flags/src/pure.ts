/**
 * `@ogygia/flags/pure`: the decisions an edge can make exactly as origin makes them, from the
 * request alone (§10.1). No dependencies, no Node built-in and no Web API at import, so an edge
 * runtime imports it as is; origin's floor and its stored-entry parse call the same functions.
 *
 * @packageDocumentation
 */

/** A pure flag's program: everything its decision reads but the identity key and the clock. It
 *  holds nothing secret (F19): it is sent to edges in `og-vary` and readable through a node URL. */
export interface FlagProgram {
	readonly kind: 'flags';
	readonly v: 1;
	/** The flag name (the entry name in `og-a`). */
	readonly name: string;
	/** Control first. */
	readonly variants: readonly string[];
	/** `weights`: hundredths of a percent per variant, in declared order, summing to 10000.
	 *  `rollout`: percent of keys that read the second variant. */
	readonly split: { readonly weights: readonly number[] } | { readonly rollout: number };
	readonly revision: number;
	/** Percent of keys that enter (default 100). */
	readonly traffic?: number;
	/** Epoch ms: before `start` and from `end` on, every key reads control. */
	readonly schedule?: { readonly start?: number; readonly end?: number };
	/** Each holdout in scope: its salt (`\0h<scope>~<revision>:`) and the percent it holds. */
	readonly holdouts?: readonly { readonly salt: string; readonly pct: number }[];
	/** The member's layer: its lane salt (`\0l<layer>~<revision>:`), its lane count and the
	 *  member's lanes `[from, to)`. */
	readonly lane?: {
		readonly salt: string;
		readonly lanes: number;
		readonly from: number;
		readonly to: number;
	};
	readonly sticky: boolean;
}

/** For devtools and CI drift checks only; the edge reads programs from `og-vary` (§2.8). */
export interface EdgeManifest {
	readonly v: 1;
	readonly instance: string;
	readonly flags: Readonly<
		Record<string, FlagProgram | { readonly pure: false; readonly why: string }>
	>;
}

import {
	decide_program,
	fmix32,
	fnv1a32,
	read_entry,
	DECIDE_PURE_SOURCE,
	READ_ENTRY_SOURCE
} from './pure-core.ts';

/** The decision origin makes for a pure flag with no stored entry: schedule → holdouts → lane →
 *  traffic → split (§5.3). `key` is the identity key (`og-vid`); `''` → control. */
export function decidePure(p: FlagProgram, key: string, now: number): string {
	return decide_program(p, key, now).variant;
}

/** The variant of `entry` in a stored cookie's value, if its revision matches; an entry source
 *  carries no program (F8). "`readEntry` returns the variant origin reads from the same entry, and
 *  nothing else: never its stamp. The HMAC is not checked (origin checks it, §2.8 "Poisoning"); a
 *  variant outside its schedule is caught by origin's recompute (private) and by `changesAt`. */
export const readEntry: (
	cookie: string | undefined,
	entry: string,
	revision: number,
	now: number
) => string | undefined = read_entry;

/** The same two functions as source text, for edges that cannot import a module (the CloudFront
 *  generator, F8). "`decidePureSource` and `readEntrySource` are built from the same code as the
 *  functions and agree with them on every input." */
export const decidePureSource: string = DECIDE_PURE_SOURCE;
/** `readEntry` as source text (F8). */
export const readEntrySource: string = READ_ENTRY_SOURCE;

export { fnv1a32, fmix32 };
