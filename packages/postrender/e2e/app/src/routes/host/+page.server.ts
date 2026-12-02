import { count_render } from '$lib/server/state.js';

/** A page whose body names the host it was asked on: one host's copy must never reach another. */
export function load({ url }) {
	return { host: url.host, render: count_render(url.pathname) };
}
