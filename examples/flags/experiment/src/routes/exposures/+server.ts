import { json } from '@sveltejs/kit';
import { events } from '$lib/server/exposures';

/** What the sink received, for the demo (and its browser test). */
export const GET = () => json(events());
