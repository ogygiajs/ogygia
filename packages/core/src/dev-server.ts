/** Running under the Vite dev server: the one signal a dev-only opening reads. A build is never
 *  one, whatever `NODE_ENV` or the mode said; outside Vite (no define) it is not one either. */
export const dev_server = (): boolean =>
	typeof __OGYGIA_DEV_SERVER__ !== 'undefined' && __OGYGIA_DEV_SERVER__;
