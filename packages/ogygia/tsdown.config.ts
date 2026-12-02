import { defineConfig } from 'tsdown';
import { library } from '@ogygia/config/tsdown';

// [0] the re-exports (every subpath forwards to `@ogygia/core`, `@ogygia/compiler` or another
//     package, left an import).
// [1] the `ogygia` command, `dist/cli.mjs`: in 0.18 it only says the command was removed. ONE
//     self-contained file, only node builtins external.
export default defineConfig([
	library({ entry: ['src/**/*.ts', '!src/**/*.d.ts', '!src/cli.ts'] }),
	{
		entry: ['src/cli.ts'],
		format: 'esm',
		platform: 'node',
		dts: false,
		clean: false, // the library build [0] cleaned dist/
		treeshake: true,
		deps: {
			alwaysBundle: [/.*/],
			neverBundle: [/^node:/]
		}
	}
]);
