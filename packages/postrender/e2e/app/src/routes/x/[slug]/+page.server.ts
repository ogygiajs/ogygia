import { count_render } from '$lib/server/state.js';

/** One segment: `/x/a%2Fb` lands here with `slug = 'a/b'`, never on the page at `/x/a/b`. */
export function load({ url, params }) {
	return { slug: params.slug, render: count_render(url.pathname) };
}
