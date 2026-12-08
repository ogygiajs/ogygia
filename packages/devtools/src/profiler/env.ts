import { isDevServer } from '@ogygia/core/plugin/utils';

/** Running under the Vite dev server (core's one answer): never a build, whatever `NODE_ENV` said. */
export function detect_dev(): boolean {
	return isDevServer();
}
