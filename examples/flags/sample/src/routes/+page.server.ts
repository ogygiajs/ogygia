import { flags, hero, newNav } from '$lib/server/flags';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	// one read, one batch: the page varies on exactly these two flags
	const { hero: arm, newNav: nav } = await flags.read(event, { hero, newNav });
	return { hero: arm, newNav: nav };
};
