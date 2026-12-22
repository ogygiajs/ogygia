/**
 * `@ogygia/flags/ofrep` (§4.2, §6.4): an adapter over an OFREP endpoint. One bulk POST per chain
 * (`io.once('bulk')`), mapped by `OF_ANSWER`; with `poll`, `changes` by conditional bulk fetches.
 *
 * @packageDocumentation
 */
import { net, type Scope } from '@ogygia/machine';
import { OF_ANSWER } from './tables.ts';
import type { Adapter, AdapterIO, Answers, EvalContext, Handles, Needs, Query } from './types.ts';

/** `ofrep()`'s options (§4.2). */
export interface OfrepOptions {
	url: string;
	name?: string;
	headers?: Record<string, string>;
	timeout?: number;
	needs?: Needs;
	handles?: Handles;
	/** The evaluation context (default: `targetingKey` from the browser key, and the traits). */
	context?: (c: EvalContext<Record<string, unknown>>) => Record<string, unknown>;
	fetch?: typeof globalThis.fetch;
	/** ms between conditional bulk fetches, for `changes`. */
	poll?: number;
}

/** One flag in an OFREP bulk response. */
export interface OfrepFlag {
	readonly key: string;
	readonly value?: unknown;
	readonly reason?: string;
	readonly variant?: string;
	readonly errorCode?: string;
}

function endpoint(url: string): string {
	return `${url.replace(/\/$/, '')}/ofrep/v1/evaluate/flags`;
}

function default_context(c: EvalContext<Record<string, unknown>>): Record<string, unknown> {
	const key = c.identity.key.browser;
	return { ...c.traits, ...(key ? { targetingKey: key } : {}) };
}

/** Maps one OFREP flag to an answer for `q` (`OF_ANSWER`). */
export function ofrep_answer(f: OfrepFlag | undefined, q: Query): Answers[string] {
	if (!f) return undefined;
	const boolean = q.kind === 'boolean';
	let value: 'boolean' | 'declared' | 'other' = 'other';
	if (typeof f.value === 'boolean') value = 'boolean';
	else if (typeof f.value === 'string' && q.variants.includes(f.value)) value = 'declared';
	const plan = OF_ANSWER.decide({
		error: f.errorCode !== undefined || f.reason === 'ERROR',
		kind: boolean ? 'boolean' : 'variant',
		value,
		variant: f.variant !== undefined && q.variants.includes(f.variant) ? 'declared' : 'other'
	});
	if (plan === 'none') return undefined;
	let variant: string;
	if (plan === 'from-value' && boolean) variant = f.value ? 'on' : 'off';
	else if (plan === 'from-value') variant = String(f.value);
	else if (plan === 'from-variant') variant = f.variant!;
	else variant = String(f.variant ?? f.value);
	return {
		variant,
		...(plan === 'from-variant' && f.value !== undefined ? { value: f.value } : {}),
		...(f.reason ? { reason: f.reason } : {}),
		...(f.variant ? { vendorId: f.variant } : {})
	};
}

/** An adapter over an OFREP endpoint. */
export function ofrep(opts: OfrepOptions): Adapter {
	const doFetch = opts.fetch ?? net.fetch;
	const ctx_of = opts.context ?? default_context;
	const bulk = async (context: Record<string, unknown>, signal: AbortSignal, etag?: string) => {
		const res = await doFetch(endpoint(opts.url), {
			method: 'POST',
			signal,
			headers: {
				'content-type': 'application/json',
				...opts.headers,
				...(etag ? { 'if-none-match': etag } : {})
			},
			body: JSON.stringify({ context })
		});
		if (res.status === 304) return { changed: false as const, etag };
		if (!res.ok) throw new Error(`ofrep: ${res.status} from ${opts.url}`);
		const body = (await res.json()) as { flags?: readonly OfrepFlag[] };
		return {
			changed: true as const,
			etag: res.headers.get('etag') ?? undefined,
			flags: new Map((body.flags ?? []).map((f) => [f.key, f]))
		};
	};
	const a: Record<string, unknown> = {
		name: opts.name ?? 'ofrep',
		decide: {
			...(opts.handles ? { handles: opts.handles } : {}),
			needs: opts.needs ?? 'identity',
			...(opts.timeout !== undefined ? { timeout: opts.timeout } : {}),
			run: async (
				queries: readonly Query[],
				c: EvalContext<Record<string, unknown>>,
				io: AdapterIO
			): Promise<Answers> => {
				const r = await io.once('bulk', () => bulk(ctx_of(c), io.signal));
				const out: Record<string, Answers[string]> = {};
				if (!r.changed) return out;
				for (const q of queries) {
					const answer = ofrep_answer(r.flags.get(q.name), q);
					if (answer !== undefined) out[q.name] = answer;
				}
				return out;
			}
		}
	};
	if (opts.poll !== undefined) {
		const every = opts.poll;
		a.changes = {
			watch: (owner: Scope) => poll(owner, every, (signal, etag) => bulk({}, signal, etag))
		};
	}
	return a as unknown as Adapter;
}

async function* poll(
	owner: Scope,
	every: number,
	fetch_bulk: (
		signal: AbortSignal,
		etag: string | undefined
	) => Promise<
		| { changed: false; etag?: string }
		| { changed: true; etag?: string; flags: Map<string, OfrepFlag> }
	>
): AsyncIterable<readonly string[]> {
	let etag: string | undefined;
	let last = new Map<string, string>();
	while (!owner.closed) {
		const r = $await(owner.task((signal) => fetch_bulk(signal, etag)));
		etag = r.etag;
		if (r.changed) {
			const next = new Map(
				[...r.flags].map(([k, f]) => [k, JSON.stringify([f.value, f.variant, f.reason])])
			);
			const names = [...next.keys(), ...last.keys()].filter(
				(k, i, all) => all.indexOf(k) === i && next.get(k) !== last.get(k)
			);
			const first = last.size === 0;
			last = next;
			if (!first && names.length) yield names;
		}
		$await(owner.task(() => new Promise<void>((resolve) => owner.timeout(resolve, every))));
	}
}
