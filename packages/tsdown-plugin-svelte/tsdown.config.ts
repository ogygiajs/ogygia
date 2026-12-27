import { defineConfig } from 'tsdown';
import { strip } from 'anumana/build';

export default defineConfig({
	entry: ['src/index.ts'],
	format: 'esm',
	platform: 'node',
	dts: true,
	clean: true,
	plugins: [strip({ check: true })]
});
