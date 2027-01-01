/**
 * The names ogygia's macros own or will own (decisions-for-review #3): a plain list, so a tool that
 * must not load the compiler (the lint plugin) reads it. Every macro's names are in it (a test
 * holds that).
 *
 * @packageDocumentation
 */

/** Every `$` name reserved for ogygia's macros. */
export const MACRO_NAMES: ReadonlyArray<string> = [
	'$await',
	'$build',
	'$decisions',
	'$dev',
	'$err',
	'$hot',
	'$layout',
	'$machine',
	'$rules',
	'$scope',
	'$warn'
];

/** The members of `@ogygia/machine`'s class `Run` the build rewrites on a `$machine` machine, each
 *  with how many of a call's first arguments name states (`$kind` is a read): each starts with `$`,
 *  and the build refuses one written without it. */
export const REWRITTEN: Readonly<Record<string, number>> = { $go: 1, $move: 2, $wait: 1, $kind: 0 };

/** The makers of `@ogygia/machine` whose options the build checks (./options-pass.ts, ./makers.ts),
 *  by name: only in plain .ts source, so the Svelte lint refuses them elsewhere. */
export const CHECKED_MAKERS: ReadonlyArray<string> = [
	'cache',
	'flights',
	'lru',
	'passQueue',
	'plainFlights',
	'plainQueue',
	'policy',
	'queue',
	'say'
];
