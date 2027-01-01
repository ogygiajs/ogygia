/**
 * The dock's Alt+O, one rule for the launcher (`ui.ts`) and the dock (`Devtools.svelte`).
 *
 * @packageDocumentation
 */

/** Is `e` the key press that opens or closes the dock: Alt with the O key, read by its place on
 *  the keyboard (Option+O on a Mac types `ø`) or by its letter (a layout that moves the O)? */
export function is_dock_key(e: Pick<KeyboardEvent, 'altKey' | 'key' | 'code'>): boolean {
	return e.altKey && (e.code === 'KeyO' || e.key === 'o' || e.key === 'O');
}
