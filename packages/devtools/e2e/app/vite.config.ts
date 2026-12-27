import { sveltekit } from '@sveltejs/kit/vite';
import { ogygia } from 'ogygia/vite';
import { devtools } from '@ogygia/devtools/vite';
import { rewrite } from '@ogygia/rewrite/vite';
import { barrels } from '@ogygia/barrels/vite';
import { testing } from '@ogygia/testing/vite';
import { flags } from '@ogygia/flags/vite';
import { strip } from 'anumana/build';
import { defineConfig } from 'vite';

// THE DEVTOOLS LAB: @ogygia/devtools' e2e fixture app. Its pages plant known problems (the dt-* labs,
// the profiler's hell / inferno / purgatory / limbo / latecomer answer-key pages, the score lab) for
// the dock, the profiler and @ogygia/testing to find; the answer keys in internal/checks drive it too.
export default defineConfig(({ command }) => ({
	// (the profiler's server build writes hidden maps by itself; PROFILER_NO_SOURCEMAPS=1 builds without
	// any, the way an app that turned them off does — what the answer key's `--no-maps` measures)
	build: {
		...(process.env.PROFILER_SOURCEMAPS ? { sourcemap: true } : {}),
		...(process.env.PROFILER_NO_SOURCEMAPS ? { sourcemap: false } : {})
	},
	// (adapter-vercel writes `.vercel/output`, a copy of the server's whole dependency tree; the dev
	// servers the specs start in this folder must not watch it)
	server: { watch: { ignored: ['**/.vercel/**'] } },
	// (LAB_FLAGS_EXTERNAL=1: flags loaded by Node as an installed package is, not through Vite:
	// profiler-dev-open.spec.ts)
	...(process.env.LAB_FLAGS_EXTERNAL ? { ssr: { external: ['@ogygia/flags'] } } : {}),
	plugins: [
		// (the dev server runs @ogygia/machine from source, where each `bug('…')` imports `anumana/code`: with
		// no other page importing it, Vite finds it late, re-optimizes and reloads the page. Stripped, a dev
		// page runs the `false` a build ships, and the dock spec's "no dependency found late" holds)
		...(command === 'serve' ? [strip()] : []),
		ogygia({
			// the palaestra's core options, so the lab's copies of its pages render the same way
			router: { serverDelta: true },
			visible: { margin: '0px' },
			presets: {
				// the hell page's second recommendations hole: a render cache the profiler's hole
				// economics can watch (hits vs misses)
				cachedRecs: { render: 'deferred', maxAge: '5m' }
			}
		}),
		// the restore lab's rewrite (hooks.server.ts, OGYGIA_RESTORE_LAB=1)
		rewrite(),
		// devtools: the SSR profiler, always (its UI islands build, its handle mounts it; secret from
		// OGYGIA_PROFILER_SECRET at runtime; + the background recorders the hell page exercises: a trap
		// for any request over 400 ms, a 1 s coarse sample every 20 s; serverTiming on in the built
		// preview too, so the hell page's own API routes answer the profiler's nested-trace ask). The
		// DOCK is on with OGYGIA_DEVTOOLS=1 (the dev-server specs set it).
		devtools({
			dock: !!process.env.OGYGIA_DEVTOOLS,
			profiler: {
				trap: { over: 400, keep: 3 },
				sample: { every: 20, window: 1000 },
				serverTiming: true
			}
		}),
		// @ogygia/testing's suite (OGYGIA_TESTING=1, the dock off): the runtime's hooks reach the testing
		// engine the test injects, with no devtools in the page
		...(process.env.OGYGIA_TESTING ? testing() : []),
		// the lab's flags (/dev-flag): the members module its instance loads
		flags(),
		// as the palaestra lists it
		barrels(),
		sveltekit()
	]
}));
