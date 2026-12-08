/** Running under the Vite dev server (`__OGYGIA_DEV_SERVER__`): never a build, whatever `NODE_ENV` said. */
export function detect_dev(): boolean {
	return typeof __OGYGIA_DEV_SERVER__ !== 'undefined' && __OGYGIA_DEV_SERVER__;
}
