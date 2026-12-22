/**
 * Two vocabularies, one mapping (§12.1): index tags (what origin files leaves by and federation
 * exchanges) and edge tags (what CDNs file objects by), in one portable alphabet,
 * `[a-z0-9._~/-]`, at most 128 characters, lower case. `edge_tag` is the one function from one to
 * the other, used by the grant and by every purge, so a purge always names what the grant filed.
 * A hash collision costs an over-purge, never a missed one.
 */
import { decisions, type Decisions } from '@ogygia/machine';
import { PREFIX_TAG_DEPTH } from './defaults.ts';
import { fnv1a64, h36 } from './hash.ts';
import type { EdgeTarget } from './types.ts';

/** One edge tag: the portable alphabet, 1 to 128 characters. */
export const EDGE_TAG_RE: RegExp = /^[a-z0-9._~/-]{1,128}$/;

/** A page and all its forms and listed-query variants (or a remote function and its payloads). */
export const resource_tag = (host: string, path: string): string =>
	`og.r.${h36(`${host}\0${path}`)}`;
/** `build8 = base36(fnv1a64(buildId)).slice(0, 8)` (§9.6): build ids are hashed, so two builds
 *  whose names share a prefix never share a tag or a KVS key prefix. */
export const build8 = (build: string): string =>
	fnv1a64(build).toString(36).padStart(8, '0').slice(0, 8);
export const build_tag = (build: string): string => `og.b.${build8(build)}`;
/** The app (`'all'`). `name` must fit the alphabet (checked where it is given). */
export const app_tag = (name: string): string => `og.o.${name}`;
/** A vary, as core files a leaf that read it (`vary_tag`): a kill switch reaches it by this tag. */
export const vary_tag = (name: string): string => `og.v.${h36(name)}`;
/** A host (multi-tenant). */
export const host_tag = (host: string): string => `og.h.${h36(host)}`;

/** Whether an app name is valid in tags (`og.o.<name>`), the bus channel and KVS keys. */
export const valid_app_name = (name: string): boolean =>
	EDGE_TAG_RE.test(`og.o.${name}`) && !name.includes('/');

/** The `og.p.` tags of a path: its prefixes to `PREFIX_TAG_DEPTH` segments, `/` included; each the
 *  lower-cased path when it fits the alphabet and length, else its hash. Lower-casing merges `/Fr`
 *  and `/fr`: an over-purge, never a missed one. */
export function prefix_tags(path: string): string[] {
	const segs = path.split('/').filter(Boolean);
	const out = [prefix_tag('/')];
	for (let i = 1; i <= Math.min(segs.length, PREFIX_TAG_DEPTH); i++)
		out.push(prefix_tag(`/${segs.slice(0, i).join('/')}`));
	return out;
}

/** The `og.p.` tag of one normalized prefix. */
export function prefix_tag(prefix: string): string {
	const t = `og.p.${prefix.toLowerCase()}`;
	return EDGE_TAG_RE.test(t) ? t : `og.p.~${h36(prefix)}`;
}

/** A prefix's depth in segments (`/` is 0). */
export const prefix_depth = (prefix: string): number => prefix.split('/').filter(Boolean).length;

/** The edge tag of an index tag: `og.*` as it is (when it fits the alphabet), anything else (a
 *  source receipt, an adopted federation tag) as `og.s.<hash>`. */
export function edge_tag(index: string): string {
	return index.startsWith('og.') && EDGE_TAG_RE.test(index) ? index : `og.s.${h36(index)}`;
}

/** Required: an evict, a deploy, `'all'` and a kill switch must reach the copy. */
const REQUIRED_RE = /^og\.[rbov]\./;
/** Optional, kept in this order: host, source, prefix. */
const OPTIONAL_ORDER = ['og.h.', 'og.s.', 'og.p.'];

export type TagsPlan =
	| { grant: 'refused'; code: 'tags_over_budget' }
	| { grant: 'cut'; ttl: 'cutTtl' }
	| { grant: 'full' };

/** The tag budget (§12.3): a required tag that does not fit refuses the edge grant (the page is
 *  kept at origin); only optional tags cut keeps the grant with its lifetime capped at `cutTtl`. */
export const TAGS: Decisions<
	{ required: 'fit' | 'over'; optional: 'fit' | 'cut'; malformed: boolean },
	TagsPlan
> = decisions({
	name: 'postrender tags',
	inputs: {
		required: ['fit', 'over'],
		optional: ['fit', 'cut'],
		malformed: [false, true]
	} as const,
	decide: (i): TagsPlan => {
		if (i.malformed || i.required === 'over') return { grant: 'refused', code: 'tags_over_budget' };
		if (i.optional === 'cut') return { grant: 'cut', ttl: 'cutTtl' };
		return { grant: 'full' };
	}
});

/** The budget for one object across `edges`: the smallest `caps.tags.max`, header bytes and per-tag
 *  bytes, and `maxTags` when the app sets one. */
export function tag_budget(
	edges: readonly EdgeTarget[],
	max_tags?: number
): { max: number; header: number; tag: number } {
	let max = max_tags ?? Infinity;
	let header = Infinity;
	let tag = 128;
	for (const e of edges) {
		max = Math.min(max, e.caps.tags.max);
		header = Math.min(header, e.caps.tags.maxHeaderBytes);
		tag = Math.min(tag, e.caps.tags.maxTagBytes);
	}
	return { max, header, tag };
}

/** Fits `tags` (edge tags) to the budget: every required tag, then the optional ones in their
 *  order while they fit. The plan, what is kept, and what was cut. */
export function fit_tags(
	tags: readonly string[],
	budget: { max: number; header: number; tag: number }
): { plan: TagsPlan; kept: string[]; cut: string[] } {
	const uniq = [...new Set(tags)];
	const malformed = uniq.some((t) => !EDGE_TAG_RE.test(t) || t.length > budget.tag);
	const required = uniq.filter((t) => REQUIRED_RE.test(t));
	const optional = OPTIONAL_ORDER.flatMap((p) => uniq.filter((t) => t.startsWith(p)));
	const bytes = (list: readonly string[]) => list.join(',').length;
	const kept = [...required];
	const cut: string[] = [];
	const over = required.length > budget.max || bytes(required) > budget.header;
	for (const t of optional) {
		if (!over && kept.length < budget.max && bytes([...kept, t]) <= budget.header) kept.push(t);
		else cut.push(t);
	}
	const plan = TAGS.decide({
		required: over ? 'over' : 'fit',
		optional: cut.length ? 'cut' : 'fit',
		malformed
	});
	return { plan, kept: plan.grant === 'refused' ? [] : kept, cut };
}
