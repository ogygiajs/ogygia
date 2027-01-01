/**
 * The dock's Alt+O, one rule for the launcher (`ui.ts`) and the dock (`Devtools.svelte`).
 *
 * @packageDocumentation
 */

/** Is `e` the key press that opens or closes the dock? */
export function is_dock_key(e: Pick<KeyboardEvent, 'altKey' | 'key' | 'code'>): boolean {
	return e.altKey && (e.key === 'o' || e.key === 'O');
}
