/**
 * Where the dock's tabs find the profiler: the `path` the build named
 * (`devtools({ profiler: { path } })`, vite.ts), else the profiler's default.
 *
 * @packageDocumentation
 */

// Declared here, not in the package's ambient file: other packages' checks (core's `tsrs -p test`)
// compile this module from source without that file.
/** The profiler's path (`devtools({ profiler: { path } })`), defined by the plugin for the dock. */
declare const __OGYGIA_PROFILER_BASE__: string | undefined;

/** The profiler's path in this app. */
export const PROFILER_BASE: string =
	typeof __OGYGIA_PROFILER_BASE__ !== 'undefined' ? __OGYGIA_PROFILER_BASE__ : '/__profiler';
