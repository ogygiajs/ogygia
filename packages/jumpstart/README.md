# @ogygia/jumpstart

A server build in a few files for [ogygia](https://ogygiajs.dev) apps, so a cold start reads a few files instead of hundreds.

```ts
// vite.config.ts
import { ogygia } from 'ogygia/vite';
import { jumpstart } from '@ogygia/jumpstart';

export default defineConfig({
	plugins: [ogygia(), jumpstart({ external: ['sharp'] }), sveltekit()]
});
```

A SvelteKit server build puts nearly every module in its own small file, and leaves dependencies in `node_modules`, where Node loads them one file at a time. On a slow serverless box that per-file cost is most of a cold start. `jumpstart()` changes the server build only:

- Every dependency is bundled in (Vite's `noExternal`), except the packages listed in `external`.
- The framework (Svelte, Kit, ogygia) and every dependency go in one chunk, `server`.
- Each region registry, a `.ts` or `.js` module that marks region imports (a block registry), gets a chunk of its own, `regions-<name>`, with the blocks it renders. Only a page that imports the registry loads it, so a page with no blocks starts as fast as before.
- App code that a registry shares with the rest of the app goes in `shared`, so a page outside the registry never loads the registry.

The client build and dev are not touched, and pages are served byte for byte as without it.

Each module's top-level code runs when it would without jumpstart, whatever chunk it is in: a dependency that only some pages import runs when the first of them loads, not at server start. One that only a page's component imports does not run when Kit's build reads the routes either; one that a `+page.server.js` or `+page.js` imports runs then, as it does without jumpstart. So a module that formats a message with a locale your hooks set, or opens a connection, behaves the same. The server build turns on Rolldown's `strictExecutionOrder` for this, which wraps each module in a small function its importer calls. That costs some size and time: on a 225-block app, the server output is about a tenth larger, and the first request to its block page about 10 ms slower, than the same chunks without it; start plus that first request still takes about half the time it takes without jumpstart.

The modules a page loads run in source order: each module's imports, in the order it lists them, before its own code, as Node runs unbundled ES modules. Two things differ from a build without jumpstart:

- Without jumpstart, a page's dependencies are imported from `node_modules`, and run before the page's own modules even when the page lists its own first. With jumpstart they run in the order the page lists them.
- A dependency that awaits at its top level holds back the modules a page lists after it until it finishes, where without jumpstart they run while it waits.

`strictExecutionOrder` needs Rolldown 1.3.3 or later (Vite 8.4 installs it with a fresh lockfile): an older Rolldown never finishes a SvelteKit 2 server build with it. Rolldown cannot yet run a module that awaits at its top level in, or below, a cycle of static imports (a barrel `index.js` that re-exports `db.js`, which awaits, and `auth.js`, which imports the barrel back) under it: the server would never finish starting. In both cases jumpstart builds without it, so every bundled dependency runs at server start (and when Kit's build reads the routes), and the build says why in one line (`jumpstart_run_order`). For the await under a cycle, `vite build` finds it after the first server build and builds the server again without `strictExecutionOrder`; a build started from code, with Vite's `build()`, cannot build again and stops with the module and the cycle named (`jumpstart_await_cycle`). Breaking the cycle (import `db.js` itself, not the barrel) or moving the await into a function brings the run order back. A `strictExecutionOrder` your Vite config sets for the server build is kept as it is.

At the end of each build, one line names every package that stayed outside the server bundle and why (`jumpstart_external`). Another (`jumpstart_file_beside`) names each bundled package whose code reads a path beside its own module (`new URL('./x', import.meta.url)`, `join(__dirname, name)`, its folder (from `import.meta.url`) joined where it is found or held in a variable and joined, `import.meta.resolve('./x')`, a `createRequire` require of a relative path): bundled, that read looks in the wrong folder, and fails only when the code runs, which may be the first request to a page, not the build.

`external` lists the packages that cannot be bundled, by package name: one with a native addon, one that reads files next to its own module (`new URL('./data.wasm', import.meta.url)`, `__dirname`), or one that must be a single instance across the process. A package listed there is imported from `node_modules` at run time, so the deploy needs it installed.

`adapter-node` and `adapter-vercel` keep the chunks as built. An adapter that bundles the server again with its own tool may merge them. See the [API reference](https://ogygiajs.dev/docs/reference/api#jumpstart).
