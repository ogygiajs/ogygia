import { rendered } from '$lib/server/renders';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ render: rendered('/') });
