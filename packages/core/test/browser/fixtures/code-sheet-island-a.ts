// An island file whose load puts its own sheet in the head and waits (code-sheet-gate.ts says why).
import { gate, preload_sheet } from './code-sheet-gate.ts';

preload_sheet('a');
await gate;

export { default } from './Counter.svelte';
/** The sheets this file's load preloads, as the compiler lists them for an island file. */
export const __og_css = ['./region-sheet.css?a'];
