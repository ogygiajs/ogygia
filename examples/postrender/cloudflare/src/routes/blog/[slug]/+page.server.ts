import { rendered } from '$lib/server/renders';
import type { PageServerLoad } from './$types';

// A post reads nothing about the visitor: one copy for everyone, kept at origin and at the edge
// until it changes.
export const load: PageServerLoad = ({ params, url }) => ({
	slug: params.slug,
	render: rendered(url.pathname)
});
