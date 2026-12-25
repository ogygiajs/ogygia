/**
 * `defineEdge` (§11.2): an edge target as given, with its caps checked against the portable tag
 * alphabet's limits, so a target that cannot hold a required tag is refused where it is wired.
 *
 * @packageDocumentation
 */
import { OgygiaError } from './messages.ts';
import type { EdgeCaps, EdgeFreshness, EdgeTarget } from './types.ts';

/** Why `caps` cannot be right, or null. */
export function edge_caps_problem(caps: EdgeCaps): string | null {
	const t = caps.tags;
	if (!(t.max >= 1)) return `caps.tags.max is ${t.max}`;
	if (!(t.maxTagBytes >= 1)) return `caps.tags.maxTagBytes is ${t.maxTagBytes}`;
	if (!(t.maxHeaderBytes >= t.maxTagBytes)) return 'caps.tags.maxHeaderBytes is below one tag';
	if (!(caps.purge.perCall >= 1)) return `caps.purge.perCall is ${caps.purge.perCall}`;
	if (!(caps.purge.perSecond > 0)) return `caps.purge.perSecond is ${caps.purge.perSecond}`;
	if (!(caps.maxFillMs > 0)) return `caps.maxFillMs is ${caps.maxFillMs}`;
	if (caps.nodes === 'kv' && caps.kvBytes === undefined) return 'a kv edge names its kvBytes';
	return null;
}

export function defineEdge<F extends EdgeFreshness>(t: EdgeTarget<F>): EdgeTarget<F> {
	const problem = edge_caps_problem(t.caps);
	if (problem !== null)
		throw new OgygiaError('postrender_edge_caps_invalid', { target: t.name, why: problem });
	if (t.caps.nodes === 'kv' && (t.publish === undefined || t.list === undefined))
		throw new OgygiaError('postrender_edge_caps_invalid', {
			target: t.name,
			why: 'a kv edge needs publish() and list()'
		});
	return t;
}
