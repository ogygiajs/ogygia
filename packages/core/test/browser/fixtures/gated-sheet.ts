// A region stylesheet that arrives only when its test opens the gate named by its query
// (`gated-sheet.ts?name`, `entry_gate('name').resolve()`): dev serves a region's CSS as a module
// (runtime/core.ts `region_fragment`), so a frame that links it waits on the gate before it paints.
import { entry_gate } from './entry-gates.ts';

const name = [...new URL(import.meta.url).searchParams.keys()].filter((k) => k !== 'import');
await entry_gate(name.join('&')).promise;
