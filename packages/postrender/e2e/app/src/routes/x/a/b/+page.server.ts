import { count_render } from '$lib/server/state.js';

/** The page that really lives at `/x/a/b`. */
export function load({ url }) {
	return { render: count_render(url.pathname) };
}
