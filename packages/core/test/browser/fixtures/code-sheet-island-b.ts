// An island file whose load puts its own sheet in the head and waits (code-sheet-gate.ts says why).
import { gate, preload_sheet } from './code-sheet-gate.ts';

preload_sheet('b');
await gate;

export { default } from './Counter.svelte';
