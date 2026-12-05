import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { import_meta_og_members, plugin_macros } from '@ogygia/config/macros-typed';
import { content } from '../src/vite/index.ts';

const AMBIENT = fileURLToPath(new URL('../ambient.d.ts', import.meta.url));

test('every import.meta.og macro content() registers is typed in its ImportMetaOg, and no other (#2391)', () => {
	expect(import_meta_og_members(AMBIENT).toSorted()).toEqual(
		plugin_macros(content()[0]).toSorted()
	);
});

test('content() registers the same macros with markdown set (#2391)', () => {
	expect(plugin_macros(content({ markdown: {} })[0]).toSorted()).toEqual(
		plugin_macros(content()[0]).toSorted()
	);
});
