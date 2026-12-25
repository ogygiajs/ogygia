/**
 * A local OFREP service (the OpenFeature Remote Evaluation Protocol): a stand-in for a flag service
 * that speaks it, answered in-process, so the example makes no network call. `ofrep({ fetch })`
 * sends its bulk evaluation here; a real app leaves `fetch` out and points `url` at the service.
 */
type OfrepRule = { variants: readonly string[]; byKey?: Readonly<Record<string, string>> };

const RULES: Readonly<Record<string, OfrepRule>> = {
	'ops/search': { variants: ['classic', 'fast'], byKey: { 'visitor-fast-0001': 'fast' } }
};

const json = (body: unknown, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), {
		headers: { 'content-type': 'application/json', ...headers }
	});

async function answer(req: Request): Promise<Response> {
	const url = new URL(req.url);
	if (req.method !== 'POST' || url.pathname !== '/ofrep/v1/evaluate/flags')
		return new Response(null, { status: 404 });
	const { context } = (await req.json()) as { context?: { targetingKey?: string } };
	const key = context?.targetingKey;
	return json(
		{
			flags: Object.entries(RULES).map(([name, rule]) => {
				const keyed = key !== undefined ? rule.byKey?.[key] : undefined;
				const variant = keyed ?? rule.variants[0]!;
				return {
					key: name,
					value: variant,
					variant,
					reason: keyed ? 'TARGETING_MATCH' : 'DEFAULT'
				};
			})
		},
		{ etag: '"rules-1"' }
	);
}

export const ofrepService = {
	fetch: (input: string | URL | Request, init?: RequestInit) => answer(new Request(input, init))
};
