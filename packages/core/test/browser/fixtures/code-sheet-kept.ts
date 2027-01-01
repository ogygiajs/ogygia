// An island file run by a kept region, whose sheet comes later, when a dynamic import of its runs
// on a later page (the test adds it).
export { default } from './Counter.svelte';
/** The sheets this file's load preloads, as the compiler lists them for an island file. */
export const __og_css = ['./region-sheet.css?kept'];
