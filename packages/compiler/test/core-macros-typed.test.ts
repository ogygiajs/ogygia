import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { import_meta_og_members, plugin_macros } from '@ogygia/config/macros-typed';
import { definePlugin } from '../src/vite/index.ts';
import { CORE_MACROS } from '../src/vite/plugin-api.ts';

const AMBIENT = fileURLToPath(new URL('../../core/ambient.d.ts', import.meta.url));

test('every core import.meta.og macro the build accepts is typed in ImportMetaOg, and no other', () => {
	expect(import_meta_og_members(AMBIENT).toSorted()).toEqual([...CORE_MACROS].toSorted());
});

test('the macro reader refuses a value that is not an ogygia plugin', () => {
	expect(() => plugin_macros({ name: 'vite-only' })).toThrow(/not an ogygia plugin/);
});

test('the macro reader records each macro a plugin registers, whatever else its build hook calls', () => {
	const plugin = definePlugin({
		name: 'probe',
		build(b) {
			b.files({ root: `${b.root}/lib`, dirs: [] });
			b.macro('one', (code) => code);
			b.macro('two', (code) => code);
		}
	});
	expect(plugin_macros(plugin)).toEqual(['one', 'two']);
});
