import { RetryStamp } from '$lib/retry-stamp.svelte.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ round: 'b', stamp: new RetryStamp('pair') });
