/**
 * Where the dock's tabs find the profiler: the `path` the build named
 * (`devtools({ profiler: { path } })`, vite.ts), else the profiler's default.
 *
 * @packageDocumentation
 */

/** The profiler's path in this app. */
export const PROFILER_BASE: string =
	typeof __OGYGIA_PROFILER_BASE__ !== 'undefined' ? __OGYGIA_PROFILER_BASE__ : '/__profiler';
