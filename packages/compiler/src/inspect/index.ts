/**
 * `ogygia/inspect` (this package's `./inspect`): what the build does to a component, and an audit of
 * a whole app, from a Node script. Node only; never in a page's bundle.
 *
 * @packageDocumentation
 */
export { inspectRegions, type InspectedRegion, type RegionInspection } from './regions.ts';
export { scanRegions, type RegionScan } from './scan.ts';
