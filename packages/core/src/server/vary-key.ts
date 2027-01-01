/**
 * The vary store's keys, pure: an entry's key, a resource's fence key and a vary's tag. Keys are
 * opaque to backends: eviction goes by the resource id index and by tags, never by key.
 *
 * @packageDocumentation
 */
import { createHash } from 'node:crypto';
import { fnv1a32 } from '../contract/hash.ts';
import type { Resource, Walk } from '../plugin/vary.ts';

/** `kind\0host\0id`: the resource whole, as the fence and the flights key it. */
export function resource_key(resource: Resource): string {
	return `${resource.kind}\0${resource.host}\0${resource.id}`;
}

/** Each `name=value` pair percent-encoded, joined with `&` in walk order. */
export function canon(walk: Walk): string {
	return walk
		.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
		.join('&');
}

/** The entry key of `resource` at `walk`: its kind, host and id whole, then the walk. */
export function vary_key(resource: Resource, walk: Walk): string {
	return `${resource_key(resource)}\0${canon(walk)}`;
}

/** The tag every leaf that read `name` carries (`og.v.<h>`), so an evict by vary reaches it. */
export function vary_tag(name: string): string {
	return `og.v.${fnv1a32(name).toString(36)}`;
}

/** `key`, or past `max` bytes its prefix and the SHA-256 of the whole, so no key is refused for its
 *  length and no two keys share one. */
export function bound_key(key: string, max: number | undefined): string {
	if (max === undefined || Buffer.byteLength(key) <= max) return key;
	const hash = createHash('sha256').update(key).digest('base64url');
	const room = Math.max(0, max - hash.length - 1);
	let head = key.slice(0, room);
	while (Buffer.byteLength(head) > room) head = head.slice(0, -1);
	return `${head}#${hash}`;
}
