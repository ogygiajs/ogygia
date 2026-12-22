import { flags, hero, promo } from '$lib/server/flags';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	// `decisions` is the read with each member's `Decision`: its variant and the rule that took it
	const d = await flags.decisions(event, { hero, promo });
	return {
		hero: { variant: d.hero.variant, by: d.hero.by },
		promo: { variant: d.promo.variant, by: d.promo.by }
	};
};

export const actions: Actions = {
	// a conversion: every `track` adapter gets it, with the arms this visitor is in
	signup: async (event) => {
		await flags.track(event, 'signup', { assignments: [hero, promo] });
		return { signedUp: true };
	}
};
