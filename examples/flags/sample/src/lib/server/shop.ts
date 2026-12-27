/**
 * The router's half of the app. A member is a `Readable`: `when()` reads a boolean flag as a gate,
 * `page()` reads a pick as the page to render, each for the request it serves.
 */
import { page, routes, when } from '@ogygia/router';
import { flags, hero, newNav } from './flags';
import ShopClassic from '$lib/shop/ShopClassic.svelte';
import ShopBold from '$lib/shop/ShopBold.svelte';
import Beta from '$lib/shop/Beta.svelte';

export const shop = routes({
	// the hero arm picks which page renders
	'/shop': page(hero.pick({ control: ShopClassic, bold: ShopBold })),
	// a closed gate means the route does not exist for this visitor: Kit's 404
	'/beta': when(
		newNav,
		page(Beta, { load: async (c) => ({ hero: (await flags.read(c, { hero })).hero }) })
	)
});
