/**
 * The commit's plan: every put of a commit, whole, before the first is issued. A module of its own,
 * so the brand that marks a planned put is private to it: the commit's body can only put what
 * `plan()` made, and a frozen plan cannot gain a tag later.
 *
 * @packageDocumentation
 */
import { vary_key, vary_tag } from './vary-key.ts';
import type { PutOptions, Resource, VaryEntry, Walk } from '../plugin/vary.ts';

declare const PLANNED: unique symbol;

/** One put, whole: its key, its entry and every option, frozen. */
export interface PlannedPut<E> {
	readonly key: string;
	readonly entry: VaryEntry<E>;
	readonly o: PutOptions;
	readonly [PLANNED]: true;
}

/**
 * Pure and synchronous: the nodes at `absent` (root-down), then the leaf, every one whole. A node
 * carries `tags` (no vary tags) and ends at `at + nodeTtl(i)` (its own vary's end); the leaf carries
 * `tags`, the `og.v.` tag of each of its varies and `ifOlderThan: started`, is read at `read`,
 * written at `at`, and ends at `at + t`. `ifOlderThan` compares with when the leaf was written, so
 * a render replaces only a leaf written before it began, and of renders that began before a leaf was
 * written none replaces it; so a stream that closes whole after an expiry replaces the expired leaf.
 */
export function plan<E>(
	resource: Resource,
	varies: Walk,
	value: E,
	absent: readonly number[],
	t: number,
	nodeTtl: (i: number) => number,
	tags: readonly string[],
	started: number,
	read: number,
	at: number,
	build: string
): readonly PlannedPut<E>[] {
	const out: PlannedPut<E>[] = [];
	const host = resource.host;
	const id = resource.id;
	for (const i of absent) {
		const ttl = nodeTtl(i);
		out.push(
			Object.freeze({
				key: vary_key(resource, varies.slice(0, i)),
				entry: Object.freeze({
					kind: 'node',
					name: varies[i]![0],
					build,
					host,
					written: at,
					expires: at + ttl
				}),
				o: Object.freeze({ ttl, id, tags: Object.freeze([...tags]) })
			}) as PlannedPut<E>
		);
	}
	const leaf_tags: string[] = [...tags];
	for (const [name] of varies) leaf_tags.push(vary_tag(name));
	out.push(
		Object.freeze({
			key: vary_key(resource, varies),
			entry: Object.freeze({
				kind: 'leaf',
				varies: Object.freeze(varies.map((v) => Object.freeze([v[0], v[1]] as const))),
				value,
				build,
				host,
				read,
				written: at,
				expires: at + t,
				tags: Object.freeze(leaf_tags)
			}),
			o: Object.freeze({ ttl: t, id, tags: Object.freeze(leaf_tags), ifOlderThan: started })
		}) as PlannedPut<E>
	);
	return Object.freeze(out);
}
