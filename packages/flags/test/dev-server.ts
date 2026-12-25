/** Core's shared dev-server answer (`core/src/dev-server.ts`), set as core's handle module sets it
 *  under the Vite dev server: what opens the dev-only gates (`overrides().allow`, `explain`). */
import { slot } from '@ogygia/machine';

export const dev_server = slot<{ dev: boolean }>({
	name: 'ogygia.dev-server',
	version: 1,
	make: () => ({ dev: false })
});
