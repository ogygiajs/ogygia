// oxlint-disable-next-line typescript/triple-slash-reference -- `import.meta.og` is declared ambient: an import would make that file a module
/// <reference path="../ambient.d.ts" />
import { writable, type Writable } from 'svelte/store';

const counter = import.meta.og.store((seed: number) => writable(seed));
const live: Writable<number> = counter(1);
void live;

const with_methods = import.meta.og.store((seed: string) => {
	const inner = writable(seed);
	return { subscribe: inner.subscribe, shout: () => inner.update((s) => s.toUpperCase()) };
});
with_methods('a').shout();

// @ts-expect-error a store factory takes the seed; a plain value is no factory
void import.meta.og.store(1);

declare const browser: boolean;
// @ts-expect-error an SSR guard that returns undefined crosses as plain data: return a store on both sides
void import.meta.og.store((seed: number) => (browser ? writable(seed) : undefined));

// @ts-expect-error the factory's only parameter is the seed
void import.meta.og.store((seed: number, step: number) => writable(seed + step));
