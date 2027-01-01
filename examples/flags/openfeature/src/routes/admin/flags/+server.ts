import { provider, type LocalFlag } from '$lib/server/provider';

/** The demo's stand-in for the provider's console: change one flag. */
export const POST = async ({ request }: { request: Request }) => {
	const { key, flag } = (await request.json()) as { key: string; flag: LocalFlag };
	provider.set(key, flag);
	return new Response(null, { status: 204 });
};
