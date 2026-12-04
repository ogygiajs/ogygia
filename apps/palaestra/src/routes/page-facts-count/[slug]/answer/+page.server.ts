import { counts_of } from '$lib/page-facts-count/counts.ts';

export const load = ({ params }) => {
	counts_of(params.slug).page_loads++;
	return { heavy: `heavy ${params.slug}` };
};
