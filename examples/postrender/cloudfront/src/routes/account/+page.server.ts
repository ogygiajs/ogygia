import { visitor } from 'ogygia/server';
import { rendered } from '$lib/server/renders';
import type { PageServerLoad } from './$types';

// The account page reads the visitor, so it is theirs alone: no tier keeps it.
export const load: PageServerLoad = (event) => ({
	name: visitor(event)?.sub ?? 'stranger',
	render: rendered('/account')
});
