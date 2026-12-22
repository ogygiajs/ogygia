/**
 * `@ogygia/flags/openfeature` (§4.2, §6.4): an adapter over the app's own OpenFeature client. ogygia
 * depends on no vendor SDK: the client is typed by the slice used.
 *
 * @packageDocumentation
 */
import type { Scope } from '@ogygia/machine';
import { OF_ANSWER } from './tables.ts';
import type { Adapter, Answers, EvalContext, FlagEvent, Handles, Needs, Query } from './types.ts';

/** An OpenFeature evaluation's details (the fields used). */
export interface EvaluationDetailsLike<T> {
	readonly value: T;
	readonly variant?: string;
	readonly reason?: string;
	readonly errorCode?: string;
}

/** An OpenFeature evaluation context. */
export interface EvaluationContextLike {
	targetingKey?: string;
	[k: string]: unknown;
}

/** The slice of the OpenFeature server `Client` used: structural, so any SDK version fits. */
export interface OpenFeatureClientLike {
	getBooleanDetails(
		key: string,
		fallback: boolean,
		context?: EvaluationContextLike
	): Promise<EvaluationDetailsLike<boolean>>;
	getStringDetails(
		key: string,
		fallback: string,
		context?: EvaluationContextLike
	): Promise<EvaluationDetailsLike<string>>;
	getObjectDetails?(
		key: string,
		fallback: unknown,
		context?: EvaluationContextLike
	): Promise<EvaluationDetailsLike<unknown>>;
	track?(name: string, context?: EvaluationContextLike, details?: Record<string, unknown>): void;
	/** The handler takes the SDK's event details as `unknown`: each SDK types them wider than the
	 *  one field read (`flagsChanged`), which the adapter narrows. */
	addHandler?(event: string, handler: (details?: unknown) => void): void;
	removeHandler?(event: string, handler: (details?: unknown) => void): void;
}

/** `openfeature()`'s options (§4.2). */
export interface OpenFeatureOptions {
	name?: string;
	timeout?: number;
	needs?: Needs;
	handles?: Handles;
	/** The evaluation context (default: `targetingKey` from the bucketing key the query names, and
	 *  the traits). */
	context?: (c: EvalContext<Record<string, unknown>>, q: Query) => EvaluationContextLike;
	/** Also read each answer's object value as its payload. */
	values?: boolean;
	/** Forward `flags.track` events to `client.track`. */
	track?: boolean;
	/** Push names from the provider's configuration-changed event (whether a provider emits it is
	 *  per provider). */
	changes?: boolean;
}

const CHANGED_EVENT = 'PROVIDER_CONFIGURATION_CHANGED';

function default_context(c: EvalContext<Record<string, unknown>>, q: Query): EvaluationContextLike {
	const key = q.identity === 'user' ? c.identity.key.user : c.identity.key.browser;
	return { ...c.traits, ...(key ? { targetingKey: key } : {}) };
}

function value_kind(v: unknown, q: Query): 'boolean' | 'declared' | 'other' {
	if (typeof v === 'boolean') return 'boolean';
	return typeof v === 'string' && q.variants.includes(v) ? 'declared' : 'other';
}

/** An adapter over an OpenFeature client: `decide`, plus `track` and `changes` when asked. Answers
 *  are mapped by `OF_ANSWER`: an error is no answer; `DEFAULT` is an answer. */
export function openfeature(client: OpenFeatureClientLike, opts: OpenFeatureOptions = {}): Adapter {
	const ctx_of = opts.context ?? default_context;
	const run = async (
		queries: readonly Query[],
		c: EvalContext<Record<string, unknown>>
	): Promise<Answers> => {
		const out: Record<string, Answers[string]> = {};
		await Promise.all(
			queries.map(async (q) => {
				const context = ctx_of(c, q);
				const boolean = q.kind === 'boolean';
				const d = boolean
					? await client.getBooleanDetails(q.name, false, context)
					: await client.getStringDetails(q.name, q.variants[0]!, context);
				const plan = OF_ANSWER.decide({
					error: d.errorCode !== undefined || d.reason === 'ERROR',
					kind: boolean ? 'boolean' : 'variant',
					value: value_kind(d.value, q),
					variant: d.variant !== undefined && q.variants.includes(d.variant) ? 'declared' : 'other'
				});
				if (plan === 'none') return;
				let variant: string;
				if (plan === 'from-value' && boolean) variant = d.value ? 'on' : 'off';
				else if (plan === 'from-value') variant = String(d.value);
				else if (plan === 'from-variant') variant = d.variant!;
				else variant = String(d.variant ?? d.value);
				let value: unknown;
				if (opts.values && client.getObjectDetails) {
					const o = await client.getObjectDetails(q.name, undefined, context);
					if (o.errorCode === undefined && o.reason !== 'ERROR') value = o.value;
				}
				out[q.name] = {
					variant,
					...(value !== undefined ? { value } : {}),
					...(d.reason ? { reason: d.reason } : {}),
					...(d.variant ? { vendorId: d.variant } : {})
				};
			})
		);
		return out;
	};
	const a: Record<string, unknown> = {
		name: opts.name ?? 'openfeature',
		decide: {
			...(opts.handles ? { handles: opts.handles } : {}),
			needs: opts.needs ?? 'identity',
			...(opts.timeout !== undefined ? { timeout: opts.timeout } : {}),
			run
		}
	};
	if (opts.track && client.track) {
		const track = client.track.bind(client);
		a.track = {
			send: async (events: readonly FlagEvent[]) => {
				for (const e of events)
					if (e.kind === 'track')
						track(
							e.name,
							{ targetingKey: e.identity.sub ?? e.identity.vid },
							{ ...(e.value !== undefined ? { value: e.value } : {}), ...e.props }
						);
			}
		};
	}
	if (opts.changes && client.addHandler && client.removeHandler) {
		const add = client.addHandler.bind(client);
		const remove = client.removeHandler.bind(client);
		a.changes = { watch: (owner: Scope) => changes_of(add, remove, owner) };
	}
	return a as unknown as Adapter;
}

async function* changes_of(
	add: NonNullable<OpenFeatureClientLike['addHandler']>,
	remove: NonNullable<OpenFeatureClientLike['removeHandler']>,
	owner: Scope
): AsyncIterable<readonly string[]> {
	const queue: (readonly string[])[] = [];
	let wake: (() => void) | null = null;
	const handler = (details?: unknown) => {
		const names = flags_changed(details);
		if (names.length) queue.push(names);
		wake?.();
	};
	add(CHANGED_EVENT, handler);
	owner.defer(() => {
		remove(CHANGED_EVENT, handler);
		wake?.();
	});
	while (!owner.closed) {
		if (queue.length) {
			yield queue.shift()!;
			continue;
		}
		await new Promise<void>((resolve) => (wake = resolve));
		wake = null;
	}
}

/** The flag names a configuration-changed event's details carry: its `flagsChanged` strings. */
function flags_changed(details: unknown): readonly string[] {
	const list =
		details !== null && typeof details === 'object'
			? (details as { flagsChanged?: unknown }).flagsChanged
			: undefined;
	return Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string') : [];
}
