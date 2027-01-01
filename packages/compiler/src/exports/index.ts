import { flights, STALE } from '@ogygia/machine';
import { analyze_exports, type ModuleShape } from './parse.ts';

/** Which barrels a caller may go through, and how far. */
export interface Policy {
	/** May this resolved module be treated as a barrel at all? */
	candidate(id: string, spec: string): boolean;
	/** Is this module a barrel even though it is impure? */
	forced(id: string, spec: string): boolean;
	/** Is this module kept whatever it looks like? */
	kept(id: string, spec: string): boolean;
	/** Follow a star into node_modules? */
	follow_packages: boolean;
}

/** Every barrel, through packages too: what reaches a component's CSS (compiler/fouc-css.ts). */
export const EVERY_BARREL: Policy = {
	candidate: () => true,
	forced: () => false,
	kept: () => false,
	follow_packages: true
};

/** Resolve `spec` from `importer` to a file id, as `caller` resolves it; null when it cannot. */
export type Resolve<Caller> = (
	spec: string,
	importer: string,
	caller: Caller
) => Promise<string | null>;

/** What a file change did: an edit leaves resolutions alone, a file added or removed does not. */
export type Change = 'create' | 'update' | 'delete';

/** Where an importer can go for a name: `import { name } from id` (`default`: a default import),
 *  or `import * as local from id` (`namespace`). */
export type Leaf = { id: string; name: string } | { id: string; namespace: true };

export type Entry = Leaf | 'own' | 'ambiguous';

export interface ExportMap {
	id: string;
	/** the barrel's usable names */
	entries: Map<string, Entry>;
	/** pure barrel → the import can be dropped once every name moved; impure → kept for effects */
	pure: boolean;
	/** null: a barrel the policy goes through; else why it does not (`entries` is then empty) */
	left: null | 'impure' | 'kept' | 'outside-project';
	/** some names could not be seen (a star into the unparsable): unknown names stay on the barrel */
	opaque: boolean;
	/** every module this map depends on: a change to any of them invalidates the map */
	deps: Set<string>;
	/** built while a neighbour was still being built by another walk: served, not cached */
	provisional: boolean;
	/** ids on the walk stack this build ran into (a cycle): the map lacks THEIR names, so it is
	 *  cached only once the walk that owns them has closed the ring (the set is empty there) */
	cycles: Set<string>;
}

const STRIP_QUERY_RE = /[?#].*$/;
const NODE_MODULES_RE = /[\\/]node_modules[\\/]/;
const PARSABLE_RE = /\.(?:[cm]?[jt]sx?|svelte\.[jt]s)$/;
const BACKSLASH_G = /\\/g;

const slashed = (id: string): string => id.replace(BACKSLASH_G, '/');

interface FileChangeListener {
	changed(id: string, change: Change): void;
}

/** One app's parsed module shapes, read once each and shared by every {@link ExportIndex}. */
export class Shapes {
	#read: (id: string) => string | null;
	#shapes = new Map<string, ModuleShape | null>();
	/** the indexes built over these shapes: they live as long as the app does */
	#dependents = new Set<FileChangeListener>();

	/** `read`: the module's source, or null when it cannot be read (virtual, binary, missing). */
	constructor(read: (id: string) => string | null) {
		this.#read = read;
	}

	/** The parsed shape of a module (cached), or null when it cannot be read or parsed. */
	get(id: string): ModuleShape | null {
		const clean = id.replace(STRIP_QUERY_RE, '');
		const key = slashed(clean);
		if (this.#shapes.has(key)) return this.#shapes.get(key)!;
		let shape: ModuleShape | null = null;
		if (PARSABLE_RE.test(clean)) {
			const code = this.#read(clean);
			if (code != null) shape = analyze_exports(code, clean);
		}
		this.#shapes.set(key, shape);
		return shape;
	}

	/** The file `id` changed: drop its shape, and everything every index built from it. */
	invalidate(id: string, change: Change = 'update'): void {
		const key = slashed(id.replace(STRIP_QUERY_RE, ''));
		this.#shapes.delete(key);
		for (const d of this.#dependents) d.changed(key, change);
	}

	/** (an index registers itself as it is built) */
	depend(d: FileChangeListener): void {
		this.#dependents.add(d);
	}
}

/** One resolver's export index: its resolutions, and each policy's barrel maps. */
export class ExportIndex<Caller = void> implements FileChangeListener {
	readonly shapes: Shapes;
	#resolve: Resolve<Caller>;
	/** One resolution per importer and specifier, as the caller that asked first resolves it. */
	#resolved = flights.keyed<{ importer: string; spec: string; caller: Caller }>()({
		name: 'exports-resolve',
		key: ['importer', 'spec'],
		ignore: {
			caller:
				'every caller of one index resolves alike (the index is per resolver), so the first one answers'
		},
		run: ({ importer, spec, caller }) => this.#resolve(spec, importer, caller),
		keep: () => Infinity
	});
	/** each policy's walk over this index's shapes and resolutions, memoized per barrel id (a policy
	 *  is one object per caller kind, made once: fouc-css's, and each plugin's through `b.exports`) */
	#walks = new Map<Policy, Walk<Caller>>();

	constructor(resolve: Resolve<Caller>, shapes: Shapes) {
		this.#resolve = resolve;
		this.shapes = shapes;
		shapes.depend(this);
	}

	/** A specifier resolved from `importer` (cached per importer and specifier). */
	async resolve(spec: string, importer: string, caller: Caller): Promise<string | null> {
		for (;;) {
			const got = await this.#resolved.get({ importer, spec, caller });
			if (got !== STALE) return got;
		}
	}

	/**
	 * The export map of a barrel, or null when the module is not a barrel `policy` lets the caller go
	 * through (not a candidate, impure and not forced, kept, unreadable). `spec` is the specifier the
	 * importer wrote: the policy sees both. Concurrent callers share one build.
	 */
	map(id: string, spec: string, policy: Policy, caller: Caller): Promise<ExportMap | null> {
		let walk = this.#walks.get(policy);
		if (walk === undefined) {
			walk = new Walk(this, policy);
			this.#walks.set(policy, walk);
		}
		return walk.map(id, spec, caller);
	}

	changed(id: string, change: Change): void {
		const any = change !== 'update';
		if (any) this.#resolved.drop(() => true);
		for (const walk of this.#walks.values()) walk.changed(id, any);
	}
}

interface Member {
	map: ExportMap;
	explicit: Set<string>;
	stars: Set<string>;
}

interface Rings {
	next: number;
	index: Map<string, number>;
	low: Map<string, number>;
	stack: string[];
	on: Set<string>;
	members: Map<string, Member>;
	broken: boolean;
}

interface Path<Caller> {
	caller: Caller;
	rings: Rings;
}

const PENDING = Symbol('pending');

type BuildAsk<Caller> = {
	id: string;
	build: { shape: ModuleShape; path: Path<Caller> } | { settled: ExportMap } | null;
};

class Walk<Caller> {
	#index: ExportIndex<Caller>;
	#policy: Policy;
	#barrels = flights.keyed<BuildAsk<Caller>>()({
		name: 'exports-barrel',
		key: ['id'],
		ignore: {
			build:
				'what the ask that starts the flight found of the file: a barrel is built once, as that caller resolves'
		},
		run: async ({ id, build }, signal): Promise<ExportMap | null> => {
			if (build === null) return null;
			if ('settled' in build) return build.settled;
			return this.#build_of(id, build.shape, build.path, signal);
		},
		keep: (map) => (map !== null && (map.provisional || map.cycles.size > 0) ? 0 : Infinity)
	});
	#building = new Map<string, ExportMap>();

	constructor(index: ExportIndex<Caller>, policy: Policy) {
		this.#index = index;
		this.#policy = policy;
	}

	changed(id: string, any: boolean): void {
		this.#barrels.drop(({ id: k }, entry) => {
			if (any || slashed(k) === id) return true;
			const map = entry.kind === 'kept' ? entry.answer : this.#building.get(k);
			if (map == null) return false;
			if (map.deps.has(id)) return true;
			for (const d of map.deps) if (slashed(d) === id) return true;
			return false;
		});
	}

	async map(id: string, spec: string, caller: Caller): Promise<ExportMap | null> {
		const clean = id.replace(STRIP_QUERY_RE, '');
		if (clean !== id) return null;
		if (this.#policy.kept(clean, spec)) return this.#left(clean, 'kept');
		if (!this.#policy.candidate(clean, spec)) return this.#left(clean, 'outside-project');
		for (;;) {
			const got = await this.#barrels.get(this.#ask(clean, spec, caller));
			if (got !== STALE) return got ?? this.#left(clean, 'impure');
		}
	}

	#left(id: string, left: NonNullable<ExportMap['left']>): ExportMap | null {
		const shape = this.#index.shapes.get(id);
		if (!shape || !shape.exports.some((e) => e.kind !== 'own')) return null;
		return {
			id,
			entries: new Map(),
			pure: shape.pure,
			left,
			opaque: false,
			deps: new Set([id]),
			provisional: false,
			cycles: new Set()
		};
	}

	#ask(id: string, spec: string, caller: Caller): BuildAsk<Caller> {
		if (this.#barrels.peek({ id }) !== undefined) return { id, build: null };
		const shape = this.#index.shapes.get(id);
		if (!shape || (!shape.pure && !this.#policy.forced(id, spec))) return { id, build: null };
		const rings: Rings = {
			next: 0,
			index: new Map(),
			low: new Map(),
			stack: [],
			on: new Set(),
			members: new Map(),
			broken: false
		};
		return { id, build: { shape, path: { caller, rings } } };
	}

	#resolve(spec: string, importer: string, path: Path<Caller>): Promise<string | null> {
		return this.#index.resolve(spec, importer, path.caller);
	}

	async #build_of(
		id: string,
		shape: ModuleShape,
		path: Path<Caller>,
		signal: AbortSignal
	): Promise<ExportMap> {
		const map: ExportMap = {
			id,
			entries: new Map(),
			pure: shape.pure,
			left: null,
			opaque: false,
			deps: new Set([id]),
			provisional: false,
			cycles: new Set()
		};
		const rings = path.rings;
		const index = rings.next++;
		rings.index.set(id, index);
		rings.low.set(id, index);
		rings.stack.push(id);
		rings.on.add(id);
		const member: Member = { map, explicit: new Set(), stars: new Set() };
		rings.members.set(id, member);
		this.#building.set(id, map);
		try {
			await this.#build(member, shape, path);
		} finally {
			if (this.#building.get(id) === map) this.#building.delete(id);
		}
		if (rings.low.get(id)! < index) return map;
		const at = rings.stack.lastIndexOf(id);
		const ids = at < 0 ? [id] : rings.stack.splice(at);
		for (const m of ids) rings.on.delete(m);
		if (ids.length === 1) {
			if (rings.broken) map.provisional = true;
			return map;
		}
		const ring: Member[] = [];
		for (const m of ids) {
			const got = rings.members.get(m);
			if (got) ring.push(got);
		}
		const maps = resolve_ring(ring, rings.broken);
		if (!rings.broken && !signal.aborted)
			for (const m of maps)
				if (m.id !== id && !m.provisional && this.#barrels.peek({ id: m.id }) === undefined)
					await this.#barrels.get({ id: m.id, build: { settled: m } });
		return maps.find((m) => m.id === id) ?? map;
	}

	async #build(member: Member, shape: ModuleShape, path: Path<Caller>): Promise<ExportMap> {
		const map = member.map;
		const id = map.id;
		const stars: { source: string; type_only: boolean }[] = [];
		const explicit = member.explicit;
		for (const rec of shape.exports) {
			if (rec.kind === 'own') {
				map.entries.set(rec.exported, 'own');
				explicit.add(rec.exported);
			} else if (rec.kind === 'reexport') {
				explicit.add(rec.exported);
				const leaf = await this.#leaf(id, rec.source, rec.imported, map, path);
				if (leaf) map.entries.set(rec.exported, leaf);
				else map.opaque = true;
			} else if (rec.kind === 'star_ns') {
				explicit.add(rec.exported);
				const target = await this.#resolve(rec.source, id, path);
				if (target)
					map.entries.set(rec.exported, {
						id: target.replace(STRIP_QUERY_RE, ''),
						namespace: true
					});
				else map.opaque = true;
			} else stars.push({ source: rec.source, type_only: rec.type_only });
		}
		for (const star of stars) {
			const target = await this.#resolve(star.source, id, path);
			if (!target || target !== target.replace(STRIP_QUERY_RE, '')) {
				map.opaque = true;
				continue;
			}
			if (!this.#policy.follow_packages && NODE_MODULES_RE.test(target)) {
				map.opaque = true;
				continue;
			}
			map.deps.add(target);
			const names = await this.#star_names(target, map, path);
			if (!names) {
				map.opaque = true;
				continue;
			}
			for (const [name, leaf] of names) {
				if (name === 'default') continue;
				if (explicit.has(name)) continue;
				const existing = map.entries.get(name);
				if (existing === undefined) map.entries.set(name, leaf);
				else if (existing !== leaf && !same_leaf(existing, leaf))
					map.entries.set(name, 'ambiguous');
			}
		}
		return map;
	}

	async #leaf(
		from: string,
		source: string,
		imported: string,
		map: ExportMap,
		path: Path<Caller>
	): Promise<Leaf | null> {
		const target = await this.#resolve(source, from, path);
		if (!target) return null;
		if (target !== target.replace(STRIP_QUERY_RE, '')) return null;
		map.deps.add(target);
		const inner = await this.#through(target, map, path);
		if (inner && inner !== PENDING) {
			const e = inner.entries.get(imported);
			if (e && e !== 'own' && e !== 'ambiguous') return e;
			if (e === 'ambiguous') return null;
		}
		return { id: target, name: imported };
	}

	async #through(
		id: string,
		parent: ExportMap,
		path: Path<Caller>
	): Promise<ExportMap | typeof PENDING | null> {
		if (this.#policy.kept(id, id)) return null;
		const s = this.#barrels.peek({ id });
		if (s?.kind === 'kept') {
			const m = s.answer;
			if (m) for (const d of m.deps) parent.deps.add(d);
			return m;
		}
		const rings = path.rings;
		if (rings.on.has(id)) {
			if (id === parent.id) return null;
			parent.cycles.add(id);
			lower(rings, parent.id, rings.index.get(id)!);
			return PENDING;
		}
		if (s !== undefined) {
			parent.provisional = true;
			return null;
		}
		const shape = this.#index.shapes.get(id);
		if (!shape || !shape.pure) return null;
		const built = await this.#barrels.get({ id, build: { shape, path } });
		if (built === STALE) {
			rings.broken = true;
			parent.provisional = true;
			return null;
		}
		if (built === null) return null;
		if (built.provisional) parent.provisional = true;
		for (const d of built.deps) parent.deps.add(d);
		if (!rings.on.has(id)) return built;
		parent.cycles.add(id);
		lower(rings, parent.id, rings.low.get(id)!);
		return PENDING;
	}

	async #star_names(
		target: string,
		parent: ExportMap,
		path: Path<Caller>,
		seen: Set<string> = new Set([parent.id])
	): Promise<Map<string, Leaf> | null> {
		const out = new Map<string, Leaf>();
		if (seen.has(target)) return out;
		seen.add(target);
		const shape = this.#index.shapes.get(target);
		if (!shape) return null;
		if (shape.pure) {
			const inner = await this.#through(target, parent, path);
			if (inner === PENDING) path.rings.members.get(parent.id)?.stars.add(target);
			if (!inner || inner === PENDING) return null;
			if (inner.opaque) parent.opaque = true;
			for (const [name, e] of inner.entries) {
				if (e === 'own') out.set(name, { id: target, name });
				else if (e !== 'ambiguous') out.set(name, e);
			}
			return out;
		}
		for (const rec of shape.exports) {
			if (rec.kind === 'own') out.set(rec.exported, { id: target, name: rec.exported });
			else if (rec.kind === 'reexport') {
				const leaf = await this.#leaf(target, rec.source, rec.imported, parent, path);
				if (leaf) out.set(rec.exported, leaf);
				else parent.opaque = true;
			} else if (rec.kind === 'star_ns') {
				const t = await this.#resolve(rec.source, target, path);
				if (t) out.set(rec.exported, { id: t.replace(STRIP_QUERY_RE, ''), namespace: true });
			} else {
				const t = await this.#resolve(rec.source, target, path);
				if (!t) {
					parent.opaque = true;
					continue;
				}
				parent.deps.add(t);
				const names = await this.#star_names(t, parent, path, seen);
				if (!names) {
					parent.opaque = true;
					continue;
				}
				for (const [n, leaf] of names) if (n !== 'default' && !out.has(n)) out.set(n, leaf);
			}
		}
		return out;
	}
}

function lower(rings: Rings, id: string, to: number): void {
	if (to < rings.low.get(id)!) rings.low.set(id, to);
}

function passed(member: Member, name: string): Leaf | 'ambiguous' | undefined {
	const e = member.map.entries.get(name);
	if (e === 'own') return { id: member.map.id, name };
	return e;
}

function join(
	a: Leaf | 'ambiguous' | undefined,
	b: Leaf | 'ambiguous' | undefined
): Leaf | 'ambiguous' | undefined {
	if (a === undefined) return b;
	if (b === undefined || a === b) return a;
	if (a === 'ambiguous' || b === 'ambiguous') return 'ambiguous';
	return same_leaf(a, b) ? a : 'ambiguous';
}

// @why a star inside a ring brings every name the ring reaches through stars from the members that do not export it themselves; two different leaves make it ambiguous, whichever member the walk began at (test: test/exports-index.test.ts › a dense ring of barrels, each starring every other, builds in time polynomial in its files and edges)
function resolve_ring(ring: Member[], broken: boolean): ExportMap[] {
	const by_id = new Map<string, Member>();
	for (const m of ring) by_id.set(m.map.id, m);
	const starred_by = new Map<string, Member[]>();
	for (const m of ring)
		for (const t of m.stars) {
			if (!by_id.has(t)) continue;
			let list = starred_by.get(t);
			if (!list) starred_by.set(t, (list = []));
			list.push(m);
		}
	const deps = new Set<string>();
	let provisional = broken;
	const names = new Set<string>();
	for (const m of ring) {
		for (const d of m.map.deps) deps.add(d);
		if (m.map.provisional) provisional = true;
		for (const name of m.map.entries.keys()) if (name !== 'default') names.add(name);
	}
	const out = ring.map((m): ExportMap => ({
		...m.map,
		entries: new Map(m.map.entries),
		deps: new Set(deps),
		provisional,
		cycles: new Set()
	}));
	for (const name of [...names].sort()) {
		const got = new Map<Member, Leaf | 'ambiguous'>();
		const work: Member[] = [];
		for (const m of ring) {
			const v = passed(m, name);
			if (v === undefined) continue;
			got.set(m, v);
			work.push(m);
		}
		while (work.length > 0) {
			const t = work.pop()!;
			const v = got.get(t);
			for (const m of starred_by.get(t.map.id) ?? []) {
				if (m.explicit.has(name)) continue;
				const before = got.get(m);
				const after = join(before, v);
				if (after === before || after === undefined) continue;
				got.set(m, after);
				work.push(m);
			}
		}
		ring.forEach((m, i) => {
			const v = got.get(m);
			if (v !== undefined && !m.explicit.has(name)) out[i]!.entries.set(name, v);
		});
	}
	return out;
}

function same_leaf(a: Entry, b: Entry): boolean {
	if (typeof a === 'string' || typeof b === 'string') return a === b;
	if ('namespace' in a || 'namespace' in b)
		return 'namespace' in a && 'namespace' in b && a.id === b.id;
	return a.id === b.id && a.name === b.name;
}
