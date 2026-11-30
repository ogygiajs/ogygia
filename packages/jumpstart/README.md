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
- Every dependency the server loads at start, most of Svelte and Kit among them, goes in one chunk, `server`.
- A dependency that only pages load (ogygia's server code is one: it loads with your hooks) goes in a chunk of exactly the pages that load it (`deps-<n>`), even when one page alone loads it, so a page runs its dependencies in the order it imports them.
- Each region registry, a `.ts` or `.js` module that marks region imports (a block registry), gets a chunk of its own, `regions-<name>`, with the blocks it renders. Only a page that imports the registry loads it, so a page with no blocks starts as fast as before.
- App code that a registry shares with the rest of the app goes in `shared`, so a page outside the registry never loads the registry.

The client build and dev are not touched, and pages are served byte for byte as without it. A dependency's top-level code, and a virtual module's that a dependency imports, runs when it would without jumpstart: a dependency that only one route imports runs when that route first loads, not at server start and not when Kit's build reads the routes, so a module that formats a message with a locale your hooks set, or opens a connection, behaves the same. Two things differ. Within one page load, two dependencies that do not import each other may run in another order than the page lists them, when other pages load them too. And the app code a registry shares (`shared`) runs together, when the first page that needs any of it loads.

At the end of each build, one line names every package that stayed outside the server bundle and why (`jumpstart_external`). Another (`jumpstart_file_beside`) names each bundled package whose code reads a path beside its own module: bundled, that read looks in the wrong folder, and fails only when the code runs, which may be the first request to a page, not the build.

`external` lists the packages that cannot be bundled, by package name: one with a native addon, one that reads files next to its own module (`new URL('./data.wasm', import.meta.url)`, `__dirname`), or one that must be a single instance across the process. A package listed there is imported from `node_modules` at run time, so the deploy needs it installed.

`adapter-node` and `adapter-vercel` keep the chunks as built. An adapter that bundles the server again with its own tool may merge them. See the [API reference](https://ogygiajs.dev/docs/reference/api#jumpstart).
