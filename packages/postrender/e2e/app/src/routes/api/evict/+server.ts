import { json, type RequestHandler } from '@sveltejs/kit';
import { store } from '$lib/server/postrender';

// A publish: every stored copy of the page, at origin and at the edge, is evicted.
export const POST: RequestHandler = async ({ request }) => {
	const { path } = (await request.json()) as { path: string };
	const out = await store.evict({ path });
	return json({ resources: out.resources, failed: out.failed.length });
};
