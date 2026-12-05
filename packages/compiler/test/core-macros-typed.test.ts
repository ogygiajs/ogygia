import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { import_meta_og_members } from '@ogygia/config/macros-typed';
import { CORE_MACROS } from '../src/vite/plugin-api.ts';

const AMBIENT = fileURLToPath(new URL('../../core/ambient.d.ts', import.meta.url));

test('every core import.meta.og macro the build accepts is typed in ImportMetaOg, and no other', () => {
	expect(import_meta_og_members(AMBIENT).toSorted()).toEqual([...CORE_MACROS].toSorted());
});
