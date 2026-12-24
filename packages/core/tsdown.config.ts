import { fileURLToPath } from 'node:url';
import { inline_markup_names } from '@ogygia/config/tsdown';
import { svelte } from '@ogygia/tsdown-plugin-svelte';
import { strip } from 'anumana/build';
import { defineConfig } from 'tsdown';
import { core_macros } from './macros.config.ts';

// Ship `.svelte` COMPONENTS and standalone `.css` into dist/ at their parallel paths, plus a
// `.svelte.d.ts` beside each component: the svelte-package treatment without compiling the
// template (packages/tsdown-plugin-svelte). Script AND markup TS is stripped, so shipped
// components are plain JS the consumer's own Svelte compiles. NOTE: svelte2tsx needs classic
// TypeScript; it hard-refuses the TS7 Go port, so this package pins `typescript@6`.
const pkg_root = fileURLToPath(new URL('.', import.meta.url));

// Build the library's JS/TS modules to dist/ with .d.ts, PRESERVING the source module
// structure (`unbundle`). Structure must stay parallel because:
//   - the compiler (@ogygia/compiler) addresses core's built files by path, through
//     contract/core-files.ts (`dist/runtime`, `dist/shims/*.js`, …);
//   - the `.svelte` wrappers import `./server/*.js` relatively.
//
// The `.svelte` COMPONENTS (with templates) are NOT compiled here — they ship as raw source
// (copied by `copy:svelte`) and the CONSUMER's vite-plugin-svelte compiles them. The `.svelte.ts`
// runes MODULES (page-store, app-state) are template-free TypeScript: tsdown strips their types
// and leaves the `$state` runes intact, so the consumer's svelte pipeline compiles the emitted
// `.svelte.js`. They are emitted as entries here (the `$app/state` vite alias imports the built
// `.svelte.js` by absolute path, so it must exist in dist even though nothing else imports it).
export default defineConfig({
	entry: ['src/**/*.ts', '!src/**/*.d.ts'],
	format: 'esm',
	platform: 'neutral', // library runs in node (vite plugin/hooks) AND the browser (runtime)
	unbundle: true,
	dts: true,
	clean: true,
	treeshake: false, // keep every module intact; nothing here is dead code
	plugins: [
		strip({ check: true }),
		core_macros(),
		svelte({ root: pkg_root }),
		inline_markup_names()
	],
	deps: {
		// never inline — peers / deps / consumer-resolved specifiers
		neverBundle: [
			'svelte',
			'svelte/compiler',
			'svelte/server',
			/^@sveltejs\/kit(\/|$)/,
			'devalue',
			'vite',
			// lazy optional peer of JsToTs — bundling would freeze a store path (it once
			// resolved to typescript/lib/version.js and shipped a ts with no ScriptTarget)
			'typescript',
			// consumer-resolved specifiers
			/^node:/,
			/^virtual:/,
			/^ogygia:/,
			/^\$app\//,
			'__sveltekit/remote',
			// the package's own `imports` (`#region-server`): the app's bundler picks browser or server
			/^#/,
			/\.svelte$/, // the 3 wrapper components (shipped as source)
			'ogygia/runtime',
			'ogygia/internal',
			'ogygia/internal/server'
		]
	}
});
