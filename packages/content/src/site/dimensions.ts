import {
	outline,
	href_of,
	with_base,
	reader_of,
	OUTLINE_TOKEN,
	READER,
	SLUG_ANYWHERE,
	SLUG_FOR,
	type Collection,
	type Outline,
	type OutlineSpec,
	type ReadContext,
	type Reader,
	type TrailScope
} from './outline.ts';
import type { NavGroup, NavItem, NavLeaf, NavRef, NavTree, Resolved } from './types.ts';
import { OgygiaError, warn } from '../messages/runtime.ts';
import { flights, STALE } from '@ogygia/machine';
import { encode_parts } from '@ogygia/core/internal/instruments';

const EDGE_SLASHES_G = /^\/+|\/+$/g;
const TRAILING_SLASHES_RE = /\/+$/;

/** One axis of the content matrix. */
export type Axis = {
	/** All values, in switcher order. The first is used if `default` is omitted. */
	values: string[];
	/** The value served at the BARE (un-prefixed) URL. Defaults to `values[0]`. */
	default?: string;
	/** Missing page in a non-default value → serve the default value's content (render, not 404). */
	fallback?: boolean;
	/** Human label for the switcher (defaults to the axis name, title-cased). */
	label?: string;
};

/** A point in the matrix — `{ version: 'v1', locale: 'fr' }`. */
export type Coordinate = Record<string, string>;

export type DimensionsSpec = {
	axes: Record<string, Axis>;
	/** Weave the outline for one coordinate. Called once per distinct coordinate (memoized). */
	resolve: (coord: Coordinate) => Outline | OutlineSpec | Promise<Outline | OutlineSpec>;
};

/** One axis of the switcher: where you are on it, and where each value would take you. */
export type SwitcherAxis = {
	axis: string;
	label: string;
	current: string;
	options: Array<{ value: string; href: string; current: boolean; missing: boolean }>;
};
export type Switcher = SwitcherAxis[];

/** What fell back for a page (which axis, from → to), or null when the page is native. */
export type Fallback = { axis: string; from: string; to: string } | null;

/**
 * An `Outline` with the coordinate extras `site()` surfaces (switcher, fallback, coordinate). As an
 * `Outline` it answers for the default coordinate: `tree(base, ctx)` is that coordinate's tree; a
 * page's own coordinate is read through `site.nav({ slug })`.
 */
export interface Dimensioned extends Outline {
	readonly __dimensioned: true;
	axes: Record<string, Axis>;
	/** The coordinate encoded in a full slug (defaults filled for absent axes). */
	coordinateOf(slug: string): Coordinate;
	/** The DEFAULT coordinate's bare addresses — the canonical set to index for search (so fallback
	 *  pages under other coordinates don't show as duplicate hits). */
	canonicalAddresses(ctx?: ReadContext): Promise<string[]>;
	/** The switcher for the coordinate in `slug`, hrefs baked for `base`. */
	switcher(slug: string, base?: string, ctx?: ReadContext): Promise<Switcher>;
	/** Which axis (if any) fell back resolving `slug`. */
	fallbackOf(slug: string, ctx?: ReadContext): Promise<Fallback>;
}

type Woven = {
	tree: NavTree;
	order: string[];
	leaves: Map<string, { leaf: NavLeaf; section: string }>;
};

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const clean = (s: string) => s.replace(EDGE_SLASHES_G, '');
const join = (...parts: string[]) => parts.map(clean).filter(Boolean).join('/');
const base_join = (base: string, prefix: string) =>
	prefix ? `${base.replace(TRAILING_SLASHES_RE, '')}/${prefix}` : base;

function leaf_slugs(items: NavTree, into = new Set<string>()): Set<string> {
	for (const n of items) {
		if (n.kind === 'leaf') into.add(n.slug);
		else if (n.kind === 'group') leaf_slugs(n.items, into);
	}
	return into;
}

function graft(own: NavTree, fb: NavTree): NavTree {
	const have = leaf_slugs(own);
	const prune = (g: NavGroup): NavGroup | null => {
		const items = g.items.flatMap((n): NavItem[] => {
			if (n.kind === 'link') return [];
			if (n.kind === 'leaf') return have.has(n.slug) ? [] : [n];
			const sub = prune(n);
			return sub ? [sub] : [];
		});
		return items.length ? { ...g, items } : null;
	};
	const into = (target: NavTree, from: NavTree): NavTree => {
		const out = target.slice();
		let at = -1;
		for (const item of from) {
			if (item.kind === 'link') continue;
			const slugs = item.kind === 'leaf' ? new Set([item.slug]) : leaf_slugs(item.items);
			let home = out.findIndex((n) =>
				n.kind === 'leaf'
					? slugs.has(n.slug)
					: n.kind === 'group' && [...leaf_slugs(n.items)].some((s) => slugs.has(s))
			);
			if (home < 0 && item.kind === 'group')
				home = out.findIndex((n) => n.kind === 'group' && n.label === item.label);
			if (home >= 0) {
				at = home;
				const n = out[home]!;
				if (item.kind === 'leaf') continue;
				if (n.kind === 'group') {
					out[home] = { ...n, items: into(n.items, item.items) };
					continue;
				}
			}
			const missing = item.kind === 'leaf' ? item : prune(item);
			if (missing && !(missing.kind === 'leaf' && have.has(missing.slug)))
				out.splice(++at, 0, missing);
		}
		return out;
	};
	return into(own, fb);
}

class Dimensions implements Dimensioned {
	readonly __dimensioned = true as const;
	readonly axes: Record<string, Axis>;

	readonly #spec: DimensionsSpec;
	readonly #names: string[];
	readonly #told_axes = new Set<string>();
	readonly #cache = flights.keyed<{ key: string; full: Coordinate }>()({
		name: 'content dimension outline',
		key: ['key'],
		ignore: { full: 'the key spells it: every axis, in order' },
		run: async ({ full }): Promise<Outline> => {
			const r = await this.#spec.resolve(full);
			return is_outline(r) ? r : outline(r as OutlineSpec);
		}
	});

	constructor(spec: DimensionsSpec) {
		this.#spec = spec;
		this.#names = Object.keys(spec.axes);
		if (this.#names.length === 0) throw new OgygiaError('content_dimensions_no_axis');
		for (const name of this.#names) {
			if (!spec.axes[name].values.includes(this.#def(name))) {
				throw new OgygiaError('content_axis_default_missing', {
					axis: name,
					value: this.#def(name)
				});
			}
		}
		this.axes = spec.axes;
	}

	#def(name: string) {
		return this.#spec.axes[name].default ?? this.#spec.axes[name].values[0];
	}

	#encode(coord: Coordinate) {
		return this.#names
			.map((n) => coord[n] ?? this.#def(n))
			.filter((v, i) => v !== this.#def(this.#names[i]))
			.join('/');
	}

	#peel(slug: string): { coord: Coordinate; rest: string; named: string[] } {
		const parts = clean(slug).split('/').filter(Boolean);
		const coord: Coordinate = {};
		const named: string[] = [];
		for (const n of this.#names) coord[n] = this.#def(n);
		let i = 0;
		for (const n of this.#names) {
			const seg = parts[i];
			if (seg !== undefined && seg !== this.#def(n) && this.#spec.axes[n].values.includes(seg)) {
				coord[n] = seg;
				named.push(n);
				i++;
			}
		}
		return { coord, rest: parts.slice(i).join('/'), named };
	}

	#locate(coord: Coordinate, address: string): { coord: Coordinate; rest: string } {
		const p = this.#peel(address);
		const at: Coordinate = { ...coord };
		for (const n of p.named) at[n] = p.coord[n]!;
		return { coord: at, rest: p.rest };
	}

	#key(coord: Coordinate) {
		return encode_parts(this.#names.map((n) => coord[n] ?? this.#def(n)));
	}

	async #outline_for(coord: Coordinate): Promise<Outline> {
		const full: Coordinate = {};
		for (const n of this.#names) full[n] = coord[n] ?? this.#def(n);
		const built = await this.#cache.get({ key: this.#key(full), full });
		return built === STALE ? this.#outline_for(coord) : built;
	}

	#fallback_coord(coord: Coordinate): Coordinate | null {
		let changed = false;
		const fb: Coordinate = {};
		for (const n of this.#names) {
			const cur = coord[n] ?? this.#def(n);
			if (this.#spec.axes[n].fallback && cur !== this.#def(n)) {
				fb[n] = this.#def(n);
				changed = true;
			} else fb[n] = cur;
		}
		return changed ? fb : null;
	}

	async #resolve_in(coord: Coordinate, rest: string, ctx: ReadContext = {}) {
		const own = await (await this.#outline_for(coord)).resolve(rest, ctx);
		if (own) return { hit: own, served: coord };
		const fb = this.#fallback_coord(coord);
		if (fb) {
			const alt = await (await this.#outline_for(fb)).resolve(rest, ctx);
			if (alt) return { hit: alt, served: fb };
		}
		return null;
	}

	async #reachable(coord: Coordinate, ctx: ReadContext = {}): Promise<string[]> {
		const own = await (await this.#outline_for(coord)).addresses(ctx);
		const fb = this.#fallback_coord(coord);
		if (!fb) return own;
		const alt = await (await this.#outline_for(fb)).addresses(ctx);
		return [...new Set([...own, ...alt])];
	}

	async #woven(coord: Coordinate, ctx: ReadContext): Promise<Woven> {
		const own = await (await this.#outline_for(coord)).tree('', ctx);
		const fb = this.#fallback_coord(coord);
		const tree = fb ? graft(own, await (await this.#outline_for(fb)).tree('', ctx)) : own;
		const order: string[] = [];
		const leaves: Woven['leaves'] = new Map();
		const walk = (items: NavTree, section: string | undefined) => {
			for (const n of items) {
				if (n.kind === 'group') walk(n.items, section ?? n.label);
				else if (n.kind === 'leaf' && !leaves.has(n.slug)) {
					order.push(n.slug);
					leaves.set(n.slug, { leaf: n, section: section ?? '' });
				}
			}
		};
		walk(tree, undefined);
		return { tree, order, leaves };
	}

	#matrix(): Coordinate[] {
		let acc: Coordinate[] = [{}];
		for (const n of this.#names) {
			acc = acc.flatMap((c) => this.#spec.axes[n].values.map((v) => ({ ...c, [n]: v })));
		}
		return acc;
	}

	#prefix_slug(coord: Coordinate, bare: string) {
		return join(this.#encode(coord), bare);
	}

	#full(
		coord: Coordinate,
		hit: { record: Resolved; collection: Collection }
	): { record: Resolved; collection: Collection } {
		return {
			collection: hit.collection,
			record: { ...hit.record, slug: this.#prefix_slug(coord, hit.record.slug) }
		};
	}

	async #tree_at(coord: Coordinate, base: string, ctx: ReadContext): Promise<NavTree> {
		const at = base_join(base, this.#encode(coord));
		if (!this.#fallback_coord(coord)) return (await this.#outline_for(coord)).tree(at, ctx);
		return with_base((await this.#woven(coord, ctx)).tree, at);
	}

	async #neighbors_at(
		coord: Coordinate,
		rest: string,
		base: string,
		ctx: ReadContext,
		scope: TrailScope
	): Promise<{ prev?: NavRef; next?: NavRef }> {
		const at = base_join(base, this.#encode(coord));
		const reslug = (ref?: NavRef) =>
			ref ? { ...ref, slug: this.#prefix_slug(coord, ref.slug) } : undefined;
		if (!this.#fallback_coord(coord)) {
			const inner = await this.#outline_for(coord);
			const { prev, next } = await inner.neighbors(rest, at, ctx, scope);
			return {
				...(prev ? { prev: reslug(prev)! } : {}),
				...(next ? { next: reslug(next)! } : {})
			};
		}
		const w = await this.#woven(coord, ctx);
		const i = w.order.indexOf(clean(rest));
		if (i < 0) return {};
		const here = w.leaves.get(w.order[i]!)!.section;
		const ref = (s: string | undefined): NavRef | undefined => {
			const l = s === undefined ? undefined : w.leaves.get(s);
			if (!l || (scope === 'group' && l.section !== here)) return undefined;
			const { slug, title: t, summary } = l.leaf;
			return {
				slug: this.#prefix_slug(coord, slug),
				href: href_of(at, slug),
				title: t,
				...(summary ? { summary } : {})
			};
		};
		const prev = ref(w.order[i - 1]);
		const next = ref(w.order[i + 1]);
		return { ...(prev ? { prev } : {}), ...(next ? { next } : {}) };
	}

	async #alias_at(coord: Coordinate, rest: string, ctx: ReadContext) {
		let canonical = await (await this.#outline_for(coord)).alias(rest, ctx);
		const fb = this.#fallback_coord(coord);
		if (canonical === undefined && fb)
			canonical = await (await this.#outline_for(fb)).alias(rest, ctx);
		return canonical === undefined ? undefined : this.#prefix_slug(coord, canonical);
	}

	async #aliases_at(coord: Coordinate, ctx: ReadContext): Promise<Map<string, string>> {
		const out = new Map(await (await this.#outline_for(coord)).aliases(ctx));
		const fb = this.#fallback_coord(coord);
		if (!fb) return out;
		const live = new Set(await this.#reachable(coord, ctx));
		for (const [old, canonical] of await (await this.#outline_for(fb)).aliases(ctx))
			if (!out.has(old) && !live.has(old)) out.set(old, canonical);
		return out;
	}

	async #slug_for_at(coord: Coordinate, c: Collection, id: string, ctx: ReadContext) {
		let bare = await reader_of(await this.#outline_for(coord), '').slug_for(c, id, ctx);
		const fb = this.#fallback_coord(coord);
		if (bare === undefined && fb)
			bare = await reader_of(await this.#outline_for(fb), '').slug_for(c, id, ctx);
		return bare === undefined ? undefined : this.#prefix_slug(coord, bare);
	}

	[READER](from: string): Reader {
		const coord = this.#peel(from).coord;
		return {
			tree: (base, ctx) => this.#tree_at(coord, base, ctx),
			resolve: async (address, ctx) => {
				const to = this.#locate(coord, address);
				const r = await this.#resolve_in(to.coord, to.rest, ctx);
				return r ? this.#full(to.coord, r.hit) : null;
			},
			alias: (address, ctx) => {
				const to = this.#locate(coord, address);
				return this.#alias_at(to.coord, to.rest, ctx);
			},
			slug_for: (c, id, ctx) => this.#slug_for_at(coord, c, id, ctx)
		};
	}

	coordinateOf(slug: string): Coordinate {
		return this.#peel(slug).coord;
	}

	async canonicalAddresses(ctx: ReadContext = {}): Promise<string[]> {
		const def_coord: Coordinate = {};
		for (const n of this.#names) def_coord[n] = this.#def(n);
		return (await this.#outline_for(def_coord)).addresses(ctx);
	}

	// @why search indexes the default coordinate, and follows its weave (test: test/lifecycle.test.ts › a dimensioned site: a page the default coordinate's live source adds is found by the next search)
	async [OUTLINE_TOKEN](ctx: ReadContext = {}): Promise<unknown> {
		const def_coord: Coordinate = {};
		for (const n of this.#names) def_coord[n] = this.#def(n);
		const ol = (await this.#outline_for(def_coord)) as {
			[OUTLINE_TOKEN]?: (ctx: ReadContext) => unknown;
		};
		return ol[OUTLINE_TOKEN]?.(ctx) ?? null;
	}

	async fallbackOf(slug: string, ctx: ReadContext = {}): Promise<Fallback> {
		const { coord, rest } = this.#peel(slug);
		const r = await this.#resolve_in(coord, rest, ctx);
		if (!r || this.#key(r.served) === this.#key(coord)) return null;
		for (const n of this.#names) {
			if ((coord[n] ?? this.#def(n)) !== (r.served[n] ?? this.#def(n))) {
				return { axis: n, from: coord[n] ?? this.#def(n), to: r.served[n] ?? this.#def(n) };
			}
		}
		return null;
	}

	async switcher(slug: string, base = '', ctx: ReadContext = {}): Promise<Switcher> {
		const { coord, rest } = this.#peel(slug);
		const out: Switcher = [];
		for (const n of this.#names) {
			const options = [];
			for (const value of this.#spec.axes[n].values) {
				const target: Coordinate = { ...coord, [n]: value };
				const r = await this.#resolve_in(target, rest, ctx);
				// @why the bare coordinate root is not a page, and 404s the prerender crawler (test: test/dimensions.test.ts › a value where the page is missing points at that coordinate's home page, flagged missing)
				const bare = r ? rest : ((await this.#reachable(target, ctx))[0] ?? '');
				options.push({
					value,
					href: href_of(base, this.#prefix_slug(target, bare)),
					current: value === (coord[n] ?? this.#def(n)),
					missing: !r
				});
			}
			out.push({
				axis: n,
				label: this.#spec.axes[n].label ?? title(n),
				current: coord[n] ?? this.#def(n),
				options
			});
		}
		return out;
	}

	tree(base = '', ctx: ReadContext = {}, ...extra: unknown[]): Promise<NavTree> {
		if (import.meta.env?.DEV) {
			if (extra.length && !this.#told_axes.has('\0third')) {
				this.#told_axes.add('\0third');
				warn('content_tree_third_argument');
			}
			const axes = Object.keys(ctx ?? {}).filter(
				(k) => this.#names.includes(k) && !this.#told_axes.has(k)
			);
			for (const a of axes) this.#told_axes.add(a);
			if (axes.length) warn('content_tree_coordinate_in_context', { axes: axes.join(', ') });
		}
		return this.#tree_at({}, base, ctx ?? {});
	}

	async resolve(slug: string, ctx: ReadContext = {}) {
		const { coord, rest } = this.#peel(slug);
		const r = await this.#resolve_in(coord, rest, ctx);
		return r ? this.#full(coord, r.hit) : null;
	}

	async addresses(ctx: ReadContext = {}): Promise<string[]> {
		const all: string[] = [];
		for (const coord of this.#matrix()) {
			for (const bare of await this.#reachable(coord, ctx))
				all.push(this.#prefix_slug(coord, bare));
		}
		return [...new Set(all)];
	}

	neighbors(slug: string, base = '', ctx: ReadContext = {}, scope: TrailScope = 'site') {
		const { coord, rest } = this.#peel(slug);
		return this.#neighbors_at(coord, rest, base, ctx, scope);
	}

	async [SLUG_ANYWHERE](collection: Collection, entryId: string, ctx: ReadContext = {}) {
		for (const coord of this.#matrix()) {
			const bare = await reader_of(await this.#outline_for(coord), '').slug_for(
				collection,
				entryId,
				ctx
			);
			if (bare !== undefined) return this.#prefix_slug(coord, bare);
		}
		return undefined;
	}

	[SLUG_FOR](collection: Collection, entryId: string, ctx: ReadContext = {}) {
		return this.#slug_for_at({}, collection, entryId, ctx);
	}

	alias(slug: string, ctx: ReadContext = {}) {
		const { coord, rest } = this.#peel(slug);
		return this.#alias_at(coord, rest, ctx);
	}

	async aliases(ctx: ReadContext = {}) {
		const out = new Map<string, string>();
		for (const coord of this.#matrix()) {
			for (const [old_slug, canonical] of await this.#aliases_at(coord, ctx)) {
				out.set(this.#prefix_slug(coord, old_slug), this.#prefix_slug(coord, canonical));
			}
		}
		return out;
	}
}

/**
 * Mint a dimensioned outline: the i18n / versioning wrapper `site()` consumes like any outline. A
 * dimension is an AXIS (version, locale), content is the MATRIX of coordinates, and an outline is
 * woven PER coordinate, on first touch. The coordinate is parsed off the FRONT of the slug, so no
 * route changes:
 *
 *  - The default value of an axis is BARE in the URL; non-defaults get a leading segment, in axis
 *    declaration order (`/v1/fr/x`, `/fr/x`, `/v1/x`, `/x`). A default value written in the URL is
 *    not a coordinate.
 *  - FALLBACK renders at every URL, never 404s: on an axis with `fallback`, a missing page serves
 *    the default value's content at the URL asked for, with a `fallback` flag. The switcher links
 *    the same page in each value, or that value's first page when it has neither. A fallback page
 *    belongs to the coordinate that serves it: it is in that coordinate's sidebar (beside the page
 *    it follows in the default value), its prev/next and its old addresses stay there.
 *  - Every link a page shows (related pages, a bare prose link) stays in the page's coordinate.
 *  - `addresses()` is the UNION across the matrix, so a page that exists in one coordinate only
 *    still prerenders.
 *  - A `resolve` that throws or rejects is not kept: the coordinate's next page tries again.
 *
 * Versions are just collections: hand `resolve` whichever collection sources a coordinate. ogygia
 * does not copy trees or read git; sourcing a version is the app's concern.
 */
export function dimensions(spec: DimensionsSpec): Dimensioned {
	return new Dimensions(spec);
}

/** Narrow an unknown to a `Dimensioned` outline. */
export function is_dimensioned(x: unknown): x is Dimensioned {
	return !!x && typeof x === 'object' && (x as Dimensioned).__dimensioned === true;
}

function is_outline(x: unknown): x is Outline {
	return (
		!!x &&
		typeof x === 'object' &&
		typeof (x as Outline).tree === 'function' &&
		typeof (x as Outline).resolve === 'function' &&
		typeof (x as Outline).addresses === 'function'
	);
}
