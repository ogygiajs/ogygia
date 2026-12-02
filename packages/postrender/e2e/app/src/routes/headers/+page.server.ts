import { count_render } from '$lib/server/state.js';

/** A page that sets its own headers: the stored copy answers with them too. */
export function load({ url, setHeaders }) {
	setHeaders({
		'x-probe': 'kept',
		'content-language': 'fr',
		'cache-control': 'public, max-age=60'
	});
	return { render: count_render(url.pathname) };
}
