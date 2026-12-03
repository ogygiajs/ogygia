import { RetryStamp } from '$lib/retry-stamp.svelte.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ stamp: new RetryStamp('mount') });
