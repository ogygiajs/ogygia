import { vendor } from '$lib/server/acme/vendor';

/** The demo's stand-in for Acme's console: set a visitor's plan, by browser id. */
export const POST = async ({ request }: { request: Request }) => {
	const { key, plan } = (await request.json()) as { key: string; plan: 'free' | 'pro' };
	vendor.setProfile(key, plan);
	return new Response(null, { status: 204 });
};
