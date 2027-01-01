// The dock's Alt+O (devtools/dock-key.ts), read by the key's place on the keyboard: Option+O on a Mac
// types `ø`, so the letter alone missed it (#2304).
import { expect, test } from 'vitest';
import { is_dock_key } from '../src/devtools/dock-key.ts';

test('Option+O on a Mac, which types ø, opens the dock', () => {
	expect(is_dock_key({ altKey: true, key: 'ø', code: 'KeyO' })).toBe(true);
});

test('Alt+O elsewhere opens it, and neither O without Alt nor Alt with another key does', () => {
	expect(is_dock_key({ altKey: true, key: 'o', code: 'KeyO' })).toBe(true);
	expect(is_dock_key({ altKey: true, key: 'O', code: 'KeyO' })).toBe(true);
	expect(is_dock_key({ altKey: false, key: 'o', code: 'KeyO' })).toBe(false);
	expect(is_dock_key({ altKey: true, key: 'π', code: 'KeyP' })).toBe(false);
});
