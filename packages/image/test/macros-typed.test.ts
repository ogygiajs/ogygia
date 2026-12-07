import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { import_meta_og_members, plugin_macros } from '@ogygia/config/macros-typed';
import { image } from '../src/vite/index.ts';

const AMBIENT = fileURLToPath(new URL('../ambient.d.ts', import.meta.url));

test('every import.meta.og macro image() registers is typed in its ImportMetaOg, and no other (#2391)', () => {
	expect(import_meta_og_members(AMBIENT).toSorted()).toEqual(plugin_macros(image()[0]).toSorted());
});

test('image() registers the same macros with its options turned on (#2391)', () => {
	expect(
		plugin_macros(
			image({ remote: { hosts: ['images.example.com'] }, markdown: false, placeholder: false })[0]
		).toSorted()
	).toEqual(plugin_macros(image()[0]).toSorted());
});
