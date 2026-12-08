import { flag } from '@ogygia/flags';
import type { PageServerLoad } from './$types';

const probe = flag('probe', 0);

export const load: PageServerLoad = (event) => ({ on: probe(event) });
