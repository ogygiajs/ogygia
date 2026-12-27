/**
 * Core's own files, as the compiler addresses them: head-on paths into the built package (never
 * `this.resolve`, which is not portable off a synthetic importer). Core knows where its files are;
 * the compiler, a separate package, asks here.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Core's package root (`src/contract/` and `dist/contract/` are both two levels down). A NATIVE
 *  path (backslashes on Windows): for the file system, never to compare against a module id. */
export const CORE_ROOT: string = fileURLToPath(new URL('../..', import.meta.url));

/** A file of core's build, by its path inside `dist/`. */
function built(file: string): string {
	return path.join(CORE_ROOT, 'dist', file);
}

let version: string | undefined;

/** Core's version, as installed (the runtime discloses it: runtime/disclose-version.ts). Read from
 *  core's `package.json` on the first call. */
export function ogygia_version(): string {
	return (version ??= (
		JSON.parse(fs.readFileSync(path.join(CORE_ROOT, 'package.json'), 'utf8')) as { version: string }
	).version);
}

/** Windows separators → posix. */
const WIN_SEP_RE = /\\/g;

/** A native path as Vite writes module ids: symlinks resolved (pnpm), forward slashes (Windows). */
export function real_posix(p: string): string {
	try {
		p = fs.realpathSync(p);
		// oxlint-disable-next-line ogygia/no-silent-failures -- kept as given; a missing path never matches an id
	} catch {}
	return p.replace(WIN_SEP_RE, '/');
}

/** A native directory as the PREFIX of the module ids inside it: `real_posix` + one trailing `/`, so a
 *  `startsWith` never matches a sibling (`ogygia-x/`) and holds on Windows, where the native path has
 *  backslashes and Vite's ids do not. */
export function id_dir(p: string): string {
	const posix = real_posix(p);
	return posix.endsWith('/') ? posix : `${posix}/`;
}

let root_id: string | undefined;

/** THE own-package test: every module id inside core starts with this. Every check of "is this id
 *  ogygia's own file" compares against it, never against CORE_ROOT. */
export function core_root_id(): string {
	return (root_id ??= id_dir(CORE_ROOT));
}

/** The two ogygia self-imports the transform injects into hosts / generated island modules. */
export const OGYGIA_INJECTED_IMPORTS: ReadonlySet<string> = new Set([
	'ogygia/internal',
	'ogygia/internal/server'
]);

let region_modules: ReadonlySet<string> | undefined;

/**
 * DIRECT paths to ogygia's OWN injected runtime entries. The transform writes `ogygia/internal` /
 * `ogygia/internal/server` into a host or a generated island module, and a host in a monorepo
 * sub-package that doesn't depend on ogygia must still resolve them.
 *
 * Always the built files: a published install ships only `dist`, and ogygia's own checkout resolves
 * the package to `dist` too (its source holds build-time macros only the build compiles), so the
 * injected imports and the rest of the app share one module, no Region/brand identity fork.
 */

/** ogygia's `Region.svelte` — either copy, as the POSIX id Vite hands the transform hook (a workspace
 *  can load the src one and the dist one both): its LateIsland import is the awaiting one where the
 *  app runs Svelte's async mode (late-island.ts). */
export function ogygia_region_modules(): ReadonlySet<string> {
	return (region_modules ??= new Set([
		`${core_root_id()}src/Region.svelte`,
		`${core_root_id()}dist/Region.svelte`
	]));
}
export const OGYGIA_INJECTED_FILES: Record<string, string> = {
	'ogygia/internal': built('internal.js'),
	'ogygia/internal/server': built('internal-server.js')
};

/** Client-side shims aliased for island modules (Kit's client runtime is absent under csr=false). */
export const APP_SHIMS: { '$app/state': string; '$app/stores': string; '$app/navigation': string } =
	{
		'$app/state': built('shims/app-state.svelte.js'),
		'$app/stores': built('shims/app-stores.js'),
		'$app/navigation': built('shims/app-navigation.js')
	};

/** On-disk stub for `ogygia:region/client-binding-stub` (csr=false client hosts): a lake placeholder
 *  and a portable binding stub both render nothing on the client. */
export const CLIENT_BINDING_STUB_FILE: string = built('ClientBindingStub.svelte');

// Kit's OWN client remote primitives (query/command/form/live), with the two router-coupled modules
// they pull in (`client.js`, `state.svelte.js`) scope-aliased to tiny stubs, so the router graph
// never loads.
export const STUB_CLIENT: string = built('shims/kit-remote/client-stub.js');
export const STUB_STATE: string = built('shims/kit-remote/state-stub.js');
export const STUB_PATHS: string = built('shims/kit-remote/paths-internal-stub.js');
/** Kit's remote functions as the browser gets them: its query makers mark each new reader. */
export const QUERY_MAKERS: string = built('shims/kit-remote/query-makers.js');

/** The prebuilt runtime dir the runtime chunk bundles (for `generateRuntimeEntrySource`); its
 *  parent is the built package the virtual table's server modules point into. */
export const RUNTIME_DIR: string = built('runtime');

/** Core's inputs to the runtime chunk besides RUNTIME_DIR's modules, in hash order. */
export const RUNTIME_INPUTS: readonly string[] = [
	built('live-transport.js'),
	built('context-bridge.js'),
	built('keep-fallback-marker.js'),
	built('shims/page-store.svelte.js'),
	built('shims/kit-remote/client-stub.js'),
	built('nested.js')
];
