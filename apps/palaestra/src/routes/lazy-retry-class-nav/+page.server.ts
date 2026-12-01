import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ round: 'a', since: new Date(0) });
