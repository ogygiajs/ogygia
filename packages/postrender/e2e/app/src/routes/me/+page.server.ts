import { visitor } from 'ogygia/server';
import { rendered } from '$lib/server/renders';
import type { PageServerLoad } from './$types';

// Reads the visitor: the page is that visitor's, so no tier keeps it.
export const load: PageServerLoad = (event) => ({
	name: visitor(event)?.sub ?? 'stranger',
	render: rendered('/me')
});
