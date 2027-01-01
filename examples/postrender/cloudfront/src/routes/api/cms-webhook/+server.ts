import { json, type RequestHandler } from '@sveltejs/kit';
import { store } from '$lib/server/postrender';

// A CMS published a post: every kept copy of its page, at origin and at the edge, is evicted. The
// next visit renders it anew.
export const POST: RequestHandler = async ({ request }) => {
	const { path } = (await request.json()) as { path: string };
	const out = await store.evict({ path });
	return json({ resources: out.resources, failed: out.failed.length });
};
