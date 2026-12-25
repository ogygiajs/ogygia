// The browser guard (§4.1): `@ogygia/flags` in a browser bundle throws `flags_imported_in_browser`.
// It names every value the server entry exports, so a browser bundle that imports one links, and the
// guard's coded error is what it sees, not a missing export.
import fs from 'node:fs';
import { expect, test } from 'vitest';
import * as server from '../src/index.ts';

/** The names `browser.ts` exports (its `export { … }` lists and `export type *`). */
function guard_exports(): Set<string> {
	const text = fs.readFileSync(new URL('../src/browser.ts', import.meta.url), 'utf8');
	const out = new Set<string>();
	for (const m of text.matchAll(/export\s*\{([^}]*)\}/g))
		for (const part of m[1]!.split(',')) {
			const name = part
				.trim()
				.split(/\s+as\s+/)
				.at(-1)!
				.trim();
			if (name) out.add(name);
		}
	return out;
}

test('the browser guard exports every value the server entry exports', () => {
	expect([...guard_exports()].sort()).toEqual(Object.keys(server).sort());
});

test('the browser guard re-exports the server entry types', () => {
	const text = fs.readFileSync(new URL('../src/browser.ts', import.meta.url), 'utf8');
	expect(text).toMatch(/export type \* from '\.\/types\.ts';/);
});

test('loading the browser guard throws flags_imported_in_browser', async () => {
	await expect(import('../src/browser.ts')).rejects.toThrow(/flags_imported_in_browser/);
});
