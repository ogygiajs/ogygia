import { json } from '@sveltejs/kit';
import { counts_of } from '$lib/page-facts-count/counts.ts';

export const GET = ({ params }) => json(counts_of(params.slug));
