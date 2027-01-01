import { describe, expect, it } from 'vitest';
import { barrels } from '@ogygia/barrels/vite';

describe('barrels() lives at @ogygia/barrels/vite, like every other plugin package', () => {
	it('the /vite entry gives the plugin: its ogygia definition and its Vite hooks', () => {
		const [def, vite] = barrels();
		expect(def.name).toBe('@ogygia/barrels');
		expect(vite.name).toBe('@ogygia/barrels:report');
	});
});
