/**
 * A stand-in for the Acme Flags service: its HTTP API, answered in-process, so the example makes no
 * network call. The app hands its `fetch` to `acmeFlags()`; a real app leaves `fetch` out and
 * points `url` at the vendor.
 */

type VendorFlag = { variants?: string[]; decide: (key: string) => string };

/** A stable 0..99 bucket of a key, the vendor's own (not ogygia's) hash. */
function bucket(key: string): number {
	let h = 0;
	for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return h % 100;
}

export function acmeVendor() {
	let maintenance = false;
	const profiles = new Map<string, { plan: 'free' | 'pro' }>();
	const events: unknown[] = [];
	const batches = new Set<string>();
	const flags: Record<string, VendorFlag> = {
		'checkout-cta': {
			variants: ['buy', 'order'],
			decide: (key) => (bucket(key) < 50 ? 'buy' : 'order')
		},
		maintenance: { decide: () => (maintenance ? 'on' : 'off') }
	};

	const json = (body: unknown, status = 200) =>
		new Response(JSON.stringify(body), {
			status,
			headers: { 'content-type': 'application/json' }
		});

	async function answer(req: Request): Promise<Response> {
		if (req.headers.get('authorization') === null) return json({ error: 'no key' }, 401);
		const url = new URL(req.url);
		if (req.method === 'POST' && url.pathname === '/v1/decide') {
			const body = (await req.json()) as { key: string; flags: { name: string }[] };
			const answers: Record<string, { variant: string; reason: string; id: string }> = {};
			for (const f of body.flags) {
				const flag = flags[f.name];
				if (flag)
					answers[f.name] = {
						variant: flag.decide(body.key),
						reason: 'rule',
						id: `acme:${f.name}`
					};
			}
			return json({ answers });
		}
		const profile = /^\/v1\/profiles\/(.+)$/.exec(url.pathname);
		if (req.method === 'GET' && profile)
			return json(profiles.get(decodeURIComponent(profile[1]!)) ?? {});
		if (req.method === 'POST' && url.pathname === '/v1/events') {
			const id = req.headers.get('idempotency-key');
			if (id === null) return json({ error: 'no idempotency key' }, 400);
			const body = (await req.json()) as { events: unknown[] };
			if (!batches.has(id)) events.push(...body.events);
			batches.add(id);
			return json({ ok: true }, 202);
		}
		if (req.method === 'GET' && url.pathname === '/v1/flags')
			return json({
				flags: Object.entries(flags).map(([key, f]) => ({
					key,
					...(f.variants ? { variants: f.variants } : {})
				}))
			});
		return json({ error: 'not found' }, 404);
	}

	return {
		fetch: (input: string | URL | Request, init?: RequestInit) => answer(new Request(input, init)),
		/** The vendor's console: flip the kill switch. */
		setMaintenance(on: boolean) {
			maintenance = on;
		},
		/** The vendor's console: a visitor's profile. */
		setProfile(key: string, plan: 'free' | 'pro') {
			profiles.set(key, { plan });
		},
		/** The events Acme received. */
		events: (): readonly unknown[] => events
	};
}

/** The one vendor the app talks to. */
export const vendor = acmeVendor();
