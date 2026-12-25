import { flags, probe } from '$lib/flags.server';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => ({
	on: (await flags.read(event, { probe })).probe
});
