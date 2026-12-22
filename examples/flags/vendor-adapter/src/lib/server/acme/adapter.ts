/**
 * `acmeFlags()`: an adapter for a flags vendor ("Acme Flags", a stand-in), written from scratch on
 * `defineAdapter`. An adapter is a name and the capabilities it has, each with its own timing:
 *
 * - `decide`: the vendor answers the flags it `handles`, one batched call per request;
 * - `context`: the vendor's profile fills the instance's traits;
 * - `track`: exposures and conversions go to the vendor's events API, a batch at a time;
 * - `catalog`: the vendor's flag list, which `checkCatalogs(flags)` compares with the code.
 *
 * Its conformance tests are `adapterContract` (./adapter.test.ts).
 */
import { defineAdapter, type Adapter, type Answers } from '@ogygia/flags';

/** The traits Acme's profiles fill. */
export type AcmeTraits = { plan?: 'free' | 'pro' };

export interface AcmeOptions {
	/** The vendor's API origin. */
	url: string;
	/** The server-side API key. */
	key: string;
	/** The flags Acme decides. A static list keeps every other flag pure (decidable at an edge). */
	handles: readonly string[];
	/** Default: the global `fetch`, read at each call. */
	fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

/** One answer in Acme's decide response. */
type AcmeAnswer = { variant: string; reason?: string; id?: string };

export function acmeFlags(opts: AcmeOptions): Adapter<AcmeTraits> {
	const call = async (path: string, init: RequestInit & { signal: AbortSignal }) => {
		const fetch = opts.fetch ?? globalThis.fetch;
		const res = await fetch(new URL(path, opts.url), {
			...init,
			headers: {
				authorization: `Bearer ${opts.key}`,
				'content-type': 'application/json',
				...(init.headers as Record<string, string> | undefined)
			}
		});
		if (!res.ok)
			throw new Error(`acme-flags: ${init.method ?? 'GET'} ${path} answered ${res.status}`);
		return res;
	};

	return defineAdapter<AcmeTraits>({
		name: 'acme',
		decide: {
			handles: opts.handles,
			// it buckets on the browser id itself, and reads no traits
			needs: 'identity',
			timeout: 150,
			batch: { max: 50 },
			async run(queries, c, io) {
				// a held-out query is answered by nobody: the floor gives it its control
				const asked = queries.filter((q) => !q.holdout);
				if (asked.length === 0) return {};
				const res = await call('/v1/decide', {
					method: 'POST',
					signal: io.signal,
					body: JSON.stringify({
						key: c.identity.key.browser,
						flags: asked.map((q) => ({ name: q.name, variants: q.variants }))
					})
				});
				const body = (await res.json()) as { answers?: Record<string, AcmeAnswer> };
				const out: Record<string, Answers[string]> = {};
				for (const q of asked) {
					const a = body.answers?.[q.name];
					// an answer outside the declared variants is no answer
					if (a === undefined || !q.variants.includes(a.variant)) continue;
					out[q.name] = {
						variant: a.variant,
						...(a.reason ? { reason: a.reason } : {}),
						...(a.id ? { vendorId: a.id } : {})
					};
				}
				return out;
			}
		},
		context: {
			provides: ['plan'],
			timeout: 120,
			async run(identity, io) {
				const key = identity.key.browser;
				if (!key) return {};
				const res = await call(`/v1/profiles/${encodeURIComponent(key)}`, { signal: io.signal });
				const body = (await res.json()) as { plan?: string };
				return body.plan === 'pro' || body.plan === 'free' ? { plan: body.plan } : {};
			}
		},
		track: {
			batch: { max: 20, ms: 250 },
			async send(events, io) {
				// the batch id is the idempotency key: Acme drops a batch it already has
				await call('/v1/events', {
					method: 'POST',
					signal: io.signal,
					headers: { 'idempotency-key': io.idempotencyKey },
					body: JSON.stringify({ events })
				});
			}
		},
		catalog: {
			async run(io) {
				const res = await call('/v1/flags', { signal: io.signal });
				const body = (await res.json()) as { flags: { key: string; variants?: string[] }[] };
				return body.flags.map((f) => ({
					name: f.key,
					...(f.variants ? { variants: f.variants } : {})
				}));
			}
		}
	});
}
