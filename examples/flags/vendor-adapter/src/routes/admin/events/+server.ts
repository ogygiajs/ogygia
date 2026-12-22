import { json } from '@sveltejs/kit';
import { vendor } from '$lib/server/acme/vendor';

/** The events Acme received. */
export const GET = () => json(vendor.events());
