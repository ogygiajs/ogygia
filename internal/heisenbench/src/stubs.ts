/**
 * Which unit-test stub a bench run loads for a specifier: one rule for the bench preload
 * (./preload.ts, which resolves it) and for the gate's module graph (./scope.ts, which follows it).
 *
 * @packageDocumentation
 */

/** The stubs' folder, relative to the repository. */
export const STUBS_DIR = 'packages/core/test/_stubs/';
/** Where the bench page's island files are (packages/core/bench/hydration-page.ts `island_file`). */
export const ISLAND_FILES = 'https://shop.example.test/_app/ogygia/';
/** The stub every island file of a bench page loads. */
export const ISLAND_STUB = 'island-module';
/** The hydrate core, whose `svelte` and region root load stand-ins. */
const HYDRATE_CORE = 'packages/core/src/runtime/hydrate-core.ts';
const APP = '$app/';
/** a realm module (`ogygia:server`) -> realm-server; an entry by its own id -> <realm>.<id> */
const REALM_RE = /^ogygia:(server|boot|region|dev)(?:\/(.+))?$/;

/** The name of the stub (a file in STUBS_DIR, without `.ts` or `.native.ts`) a bench run loads for
 *  `specifier` imported from `parent` (a path or URL, a query allowed), or null for none. */
export function stub_of(specifier: string, parent: string | undefined): string | null {
	if (parent !== undefined && (specifier === 'svelte' || specifier === './RegionRoot.svelte')) {
		const q = parent.indexOf('?');
		if ((q === -1 ? parent : parent.slice(0, q)).endsWith(HYDRATE_CORE))
			return specifier === 'svelte' ? 'svelte-hydrate' : 'region-root';
	}
	if (specifier.startsWith(APP)) return `app-${specifier.slice(APP.length)}`;
	const realm = REALM_RE.exec(specifier);
	if (realm) return realm[2] ? `${realm[1]}.${realm[2]}` : `realm-${realm[1]}`;
	return null;
}
