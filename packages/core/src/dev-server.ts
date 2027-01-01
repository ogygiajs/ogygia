import { slot as shared } from '@ogygia/machine';

const answer = shared<{ dev: boolean }>({
	name: 'ogygia.dev-server',
	version: 1,
	make: () => ({ dev: false })
});

/** Core's handle module only, as it loads: whether this process runs under the Vite dev server. */
export function set_dev_server(dev: boolean): void {
	answer.dev = dev;
}

/** Running under the Vite dev server: the one answer every dev-only opening reads, from any copy of
 *  any package. A build is never one, whatever `NODE_ENV` or the mode said; before core's handle
 *  module loads, or outside Vite, it is not one either. */
export const dev_server = (): boolean => answer.dev;
