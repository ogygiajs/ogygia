// An island file whose load preloads a sheet another island file shares (code-sheet-gate.ts).
import { preload_sheet } from './code-sheet-gate.ts';

preload_sheet('shared');

export { default } from './Counter.svelte';
/** The sheets this file's load preloads, as the compiler lists them for an island file. */
export const __og_css = ['./region-sheet.css?shared'];
