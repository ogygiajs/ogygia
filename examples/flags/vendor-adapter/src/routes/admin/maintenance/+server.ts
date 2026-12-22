import { vendor } from '$lib/server/acme/vendor';

/** The demo's stand-in for Acme's console: flip the kill switch. */
export const POST = async ({ request }: { request: Request }) => {
	vendor.setMaintenance(((await request.json()) as { on: boolean }).on);
	return new Response(null, { status: 204 });
};
