import { rendered } from '$lib/server/renders';
import type { PageServerLoad } from './$types';

// Reads nothing about the visitor: one copy for everyone, at origin and at the edge.
export const load: PageServerLoad = ({ params, url }) => ({
	slug: params.slug,
	render: rendered(url.pathname)
});
