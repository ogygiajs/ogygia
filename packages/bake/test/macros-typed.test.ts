import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { import_meta_og_members, plugin_macros } from '@ogygia/config/macros-typed';
import { bake } from '../src/index.ts';

const AMBIENT = fileURLToPath(new URL('../ambient.d.ts', import.meta.url));

test('every import.meta.og macro bake() registers is typed in its ImportMetaOg, and no other (#2391)', () => {
	expect(import_meta_og_members(AMBIENT).toSorted()).toEqual(plugin_macros(bake()).toSorted());
});
