/**
 * The search palette's code, loaded once on the first intent (`Search.svelte`, the light half). Made
 * here, in a .ts module, so the build checks its options and ships no runtime check of them.
 *
 * @packageDocumentation
 */
import { flights, type Flights } from '@ogygia/machine';
import { download, import_again } from '@ogygia/core/internal/instruments';

/** The palette's module: one download, shared by every search box on the page. */
export const palette: Flights<void, typeof import('./SearchPalette.svelte')> = flights({
	name: 'search palette',
	run: import_again(() => import('./SearchPalette.svelte')),
	retry: download
});
