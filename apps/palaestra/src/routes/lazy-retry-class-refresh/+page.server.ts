import { RetryStamp } from '$lib/retry-stamp.svelte.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ cookies }) => {
	const round = cookies.get('retry-stamp-round');
	return round ? { round, stamp: new RetryStamp('refresh') } : { round: '0' };
};
