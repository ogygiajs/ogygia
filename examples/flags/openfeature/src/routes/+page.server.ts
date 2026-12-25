import { flags, bannerCopy, checkoutV2, maintenance, search } from '$lib/server/flags';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const d = await flags.decisions(event, { maintenance, bannerCopy, checkoutV2, search });
	// what decided each, for the demo: `adapter:<name>`, or the rule of the declaration
	const by = (x: { by: string; adapter?: string }) => (x.adapter ? `${x.by}:${x.adapter}` : x.by);
	return {
		maintenance: { on: d.maintenance.variant === 'on', by: by(d.maintenance) },
		bannerCopy: { variant: d.bannerCopy.variant, by: by(d.bannerCopy) },
		checkoutV2: { on: d.checkoutV2.variant === 'on', by: by(d.checkoutV2) },
		search: { variant: d.search.variant, by: by(d.search) }
	};
};
