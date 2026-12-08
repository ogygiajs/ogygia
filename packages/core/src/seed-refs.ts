/**
 * SEED REFERENCES — island props that point into the page seed instead of copying it.
 *
 * THE DUPLICATION: on a csr=false page the handle ships `page.data` once as the page seed (so
 * islands can read `$page`), and every island ships its props as its own sidecar. A CMS page hands
 * each block island its slice of the same `page.data` tree, so the same JSON crosses twice —
 * measured on one landing page: 674 KB of seed and 481 KB of props, of which 94% were verbatim
 * seed subtrees. Twice the bytes, and twice the server-side serialization (the larger part of that
 * page's remaining TTFB gap to a plain Kit render).
 *
 * THE CODEC: when the seed ships, an island's props are serialized RELATIVE to it. Any plain
 * object / array in the props that is also a node of `page.data` — by IDENTITY (the app passed the
 * same object) or by STRUCTURE (the app cloned it: a JSON round-trip, a spread — CMS SDKs do) — is
 * written as `["OgygiaSeedRef", <path>]`, a path from `page.data` to that node. The client revives
 * the reference against the ONE parsed seed of its document (the same graph `page.data` reads —
 * `runtime/seeds.ts`) and hands the island the seed's own node, by reference: island props are a
 * snapshot either way, and the DEV mutation guard warns on a write into them. Largest matching
 * ancestor wins, so a block whose whole props object is one seed node becomes one short reference.
 *
 * WHAT MATCHES: plain objects and arrays whose subtree holds only plain objects, arrays, primitives
 * and Dates — no class instances (wired values, stores, snippets keep their own codec), no Maps or
 * Sets, no cycles. Small nodes are skipped (`min_bytes`): a reference costs ~30 bytes, so it must
 * save more than that.
 *
 * WHEN: only inside Kit's page pass of THIS document, and only when the seed ships — a reference
 * into a seed that never arrives would be a hole in the island's props. The decision is made ONCE
 * per request, when the document tail renders (server/props-wire.ts): every island on the page
 * gets references then, whichever rendered first. Every other render root (a hole endpoint, a
 * baked ticket, a foreign fragment) never references: its props must be self-contained wherever
 * the HTML is spliced.
 *
 * ONE WALK PER NODE PER REQUEST: `measure` visits a node once and remembers what it learned —
 * byte estimate, referenceability, JSON-exactness, a streamed promise inside — as ONE NUMBER in a
 * memo shared by every root measured in the same request (`set_measure_memo_reader`; the handle
 * hands out its request's memo). The seed's `page.data` is walked once; the twenty block islands
 * whose props ARE seed nodes cost a lookup each, not a walk each; the shaped seed, the props plans
 * and the handle's lane / streaming decisions all read the same memo. Nothing is allocated per
 * node beyond the memo entry: no measure object, no cycle stack (the memo's in-progress mark is
 * the cycle detector), no path array until a node is actually referenced.
 *
 * Universal module (no Node imports): the walk runs on both legs, the index + reducer on the server
 * (./seed-index.ts, reached only from the page seed's step), the resolver on the client, and the
 * unit tests exercise both ends against a real devalue round trip.
 */
import { BROWSER } from 'esm-env';
import { brand_lost, builtin_proto } from './portable-form.ts';

// The client half (tag + reviver) is a leaf of its own: seed-ref-reviver.ts says why.
export {
	SEED_REF_KEY,
	resolve_seed_ref,
	seed_ref_reviver,
	type SeedPath
} from './seed-ref-reviver.ts';

/** A node the codec may reference: a plain object or an array (own prototype only). */
export function is_plain(v: unknown): v is Record<string, unknown> | unknown[] {
	if (v === null || typeof v !== 'object') return false;
	if (Array.isArray(v)) return true;
	const proto = Object.getPrototypeOf(v);
	return proto === Object.prototype || proto === null;
}

const is_thenable = (v: unknown): boolean =>
	typeof (v as { then?: unknown } | null)?.then === 'function';
/** What one walk learns about a subtree. */
export interface Measure {
	/** Byte estimate of the subtree's serialized form (a threshold input, not an exact count). */
	readonly bytes: number;
	/** Referenceable: plain objects / arrays / plain leaves only, no cycle — a seed ref may point
	 *  at it and the client reads it back as the same plain data. */
	readonly ref: boolean;
	/** JSON-exact: `JSON.stringify` + `JSON.parse` reproduce it — no undefined, Date, bigint,
	 *  non-finite number, -0, class instance, Map/Set, cycle. What picks the JSON lane. */
	readonly json: boolean;
	/** A thenable somewhere inside (a streamed load promise the handle must stage or settle). */
	readonly thenable: boolean;
}

/** Referenceable, in a packed measure (one number per node: `bytes * 16 + flags`). */
export const F_REF = 1;
const F_JSON = 2;
const F_THENABLE = 4;
/** May reach the seed: see {@link MeasureMemo.seed_sizes}. */
export const F_SEED = 8;
const FLAGS = 15;
const P_OPAQUE = 0; // function, symbol, class instance, Map/Set, a cycle: 0 bytes, no lane
const P_THENABLE = F_THENABLE;
const P_NULLISH_JSON = 4 * 16 + F_REF + F_JSON; // null, boolean
const P_UNDEFINED = 4 * 16 + F_REF;
const P_NUMBER = 8 * 16 + F_REF + F_JSON;
const P_NUMBER_NOJSON = 8 * 16 + F_REF; // NaN, ±Infinity, -0
const P_BIGINT = 8 * 16 + F_REF;
const P_DATE = 24 * 16 + F_REF;
/** The memo mark of a node whose walk has not finished: meeting it again is a cycle. */
const IN_PROGRESS = -1;
/** The smallest node a seed reference may replace: a reference costs ~30 bytes, so it must save more. */
export const SEED_MIN_BYTES = 96;

/** The byte estimate of a packed measure (exact up to 2^49 bytes, which no seed reaches). */
export const bytes_of = (p: number): number => (p - (p & FLAGS)) / 16;

function unpack(p: number): Measure {
	return {
		bytes: bytes_of(p),
		ref: (p & F_REF) !== 0,
		json: (p & F_JSON) !== 0,
		thenable: (p & F_THENABLE) !== 0
	};
}

/**
 * Per-node measures, shared across every root measured in one request (the handle installs a
 * reader); a fresh one per root outside a request. The page seed is its first root when the page is
 * known before any island's props (server/document-seeds.ts `walk_page_seed`): the seed's walk
 * fills it, and every root measured after says of each node whether it may reach the seed.
 */
export class MeasureMemo {
	/** plain object / array → packed measure */
	readonly nodes: Map<object, number> = new Map();
	/**
	 * The byte estimates of the seed's referenceable nodes, published when the seed's walk ends
	 * (`null` before). A node measured after it carries F_SEED exactly when it is at least
	 * SEED_MIN_BYTES and is a seed node, or is referenceable with a seed node of its estimate, or
	 * has such a child: the only nodes a plan against that seed can match in or under. Measured
	 * before it, every node of that size carries F_SEED (it may).
	 */
	seed_sizes: Pick<ReadonlySet<number>, 'has'> | null = null;
	/** the seed index whose walk published `seed_sizes` */
	seed: object | null = null;
}

/** The seed's walk (seed-index.ts): what {@link measure} tells it of each plain node of at least
 *  `min` bytes, with the node's parent (`null`: the root) and its key there. */
export interface SeedRecorder {
	readonly min: number;
	/** A node this walk measured, `p` its measure. */
	measured(v: object, parent: object | null, key: string | number, p: number): void;
	/** A node the memo already held (another root's, or met before in this walk). */
	known(v: object, parent: object | null, key: string | number): void;
}

/** True when the walk that filled `memo` found `v` JSON-exact: it holds no function at any depth. */
export function json_node(memo: MeasureMemo, v: object): boolean {
	const p = memo.nodes.get(v);
	return p !== undefined && p !== IN_PROGRESS && (p & F_JSON) !== 0;
}

function is_array_proto(proto: object | null): boolean {
	return (
		proto === Array.prototype ||
		proto === Object.prototype ||
		(Array.isArray(proto) && builtin_proto(proto))
	);
}

/**
 * The one walk: measure a value (post-order, memoised per plain node in `memo`). Every child is
 * measured even after one disqualifies the parent: a clean sibling deeper in the tree must still
 * get its own entry. Strings never enter the memo. A node already in the memo — from this root or
 * from any other root measured with the same memo — is a lookup. `rec`: the seed's walk, told
 * where each node it meets sits (its parent, `null` for the root, and its key there).
 */
export function measure(v: unknown, memo: MeasureMemo, rec: SeedRecorder | null = null): number {
	return measure_at(v, memo, rec, null, '');
}

function measure_at(
	v: unknown,
	memo: MeasureMemo,
	rec: SeedRecorder | null,
	parent: object | null,
	key: string | number
): number {
	switch (typeof v) {
		case 'string':
			return (v.length + 2) * 16 + F_REF + F_JSON;
		case 'number':
			return Number.isFinite(v) && !Object.is(v, -0) ? P_NUMBER : P_NUMBER_NOJSON;
		case 'boolean':
			return P_NULLISH_JSON;
		case 'undefined':
			return P_UNDEFINED;
		case 'bigint':
			return P_BIGINT;
		case 'object':
			break;
		default:
			return P_OPAQUE; // function, symbol
	}
	if (v === null) return P_NULLISH_JSON;
	if (v instanceof Date) return P_DATE;
	const array = Array.isArray(v);
	const proto: unknown = array ? Array.prototype : Object.getPrototypeOf(v);
	if (!array && proto !== Object.prototype && proto !== null)
		return is_thenable(v) ? P_THENABLE : P_OPAQUE;
	const nodes = memo.nodes;
	const cached = nodes.get(v);
	if (cached !== undefined) {
		// An ancestor still being walked: a cycle — opaque to the parent (never a lane, never a ref).
		if (cached === IN_PROGRESS) return P_OPAQUE;
		if (!BROWSER && rec !== null && bytes_of(cached) >= rec.min) rec.known(v, parent, key);
		return cached;
	}
	// A plain-looking object carrying a SYMBOL key is a branded value (a held region, an og.$ fn
	// descriptor, a hub brand) that a devalue reducer claims: JSON would drop the brand and a seed
	// reference would copy it without one. Opaque, like a class instance.
	if (!array && brand_lost(v) !== null) {
		nodes.set(v, P_OPAQUE);
		return P_OPAQUE;
	}
	if (!array && Object.getOwnPropertySymbols(v).length > 0) {
		nodes.set(v, P_OPAQUE);
		return P_OPAQUE;
	}
	let bytes = 0;
	let lanes = proto === null ? F_REF : F_REF | F_JSON; // and-accumulated: one disqualified child clears the lane
	let any = 0; // or-accumulated
	// The in-progress mark (the cycle detector) is written only when a child is an object that could
	// lead back here — a leaf-only node (most of a CMS tree: a row, a link, a tag list) writes the
	// memo once, not twice.
	let marked = false;
	if (array) {
		for (let i = 0; i < v.length; i++) {
			const c = v[i];
			if (typeof c === 'string') {
				bytes += c.length + 3;
				continue;
			}
			if (!marked && typeof c === 'object' && c !== null) {
				nodes.set(v, IN_PROGRESS);
				marked = true;
			}
			const p = measure_at(c, memo, rec, v, i);
			bytes += bytes_of(p) + 1;
			lanes &= p;
			any |= p;
		}
		if (
			!BROWSER &&
			lanes & F_JSON &&
			(Reflect.ownKeys(v).length !== v.length + 1 ||
				!is_array_proto(Object.getPrototypeOf(v) as object | null))
		)
			lanes &= ~F_JSON;
	} else {
		let own = 0;
		for (const key in v) {
			own++;
			const c = (v as Record<string, unknown>)[key];
			if (typeof c === 'string') {
				bytes += c.length + key.length + 5;
				continue;
			}
			// An `undefined` PROPERTY keeps the JSON lane: `JSON.stringify` drops the key, and reading
			// it back gives `undefined` either way (only `key in obj` would tell — nothing on the wire
			// relies on that). One such leaf in a 690 KB CMS tree was pushing the whole seed onto the
			// devalue lane. An `undefined` ARRAY ELEMENT stays devalue: JSON would turn it into null.
			if (c === undefined) {
				bytes += key.length + 4;
				continue;
			}
			if (!marked && typeof c === 'object' && c !== null) {
				nodes.set(v, IN_PROGRESS);
				marked = true;
			}
			const p = measure_at(c, memo, rec, v, key);
			bytes += bytes_of(p) + key.length + 3;
			lanes &= p;
			any |= p;
		}
		if (!BROWSER && lanes & F_JSON && Object.getOwnPropertyNames(v).length !== own)
			lanes &= ~F_JSON;
	}
	let seed = 0;
	if (bytes >= SEED_MIN_BYTES) {
		const sizes = BROWSER || rec !== null ? null : memo.seed_sizes;
		if (sizes === null || any & F_SEED || (lanes & F_REF && sizes.has(bytes))) seed = F_SEED;
	}
	const result = bytes * 16 + (lanes & (F_REF | F_JSON)) + (any & F_THENABLE) + seed;
	nodes.set(v, result);
	if (!BROWSER && rec !== null && bytes >= rec.min) rec.measured(v, parent, key, result);
	return result;
}

export interface Analysis {
	root: Measure;
	memo: MeasureMemo;
}

type MemoReader = () => MeasureMemo | null;
let memo_reader: MemoReader | null = null;

/** Server (`hooks.ts`) installs a request-scoped reader: every root measured during one request
 *  shares one memo, so a subtree reached from two roots (the seed and an island's props) is walked
 *  once. `null` uninstalls; off-request (a hole endpoint, a test) each root gets its own memo. */
export function set_measure_memo_reader(fn: MemoReader | null): void {
	memo_reader = fn;
}

const analysis_cache = new WeakMap<object, Analysis>();

/** The walk, cached per plain root object: the seed's `page.data` is measured once per request
 *  however many islands, lanes and decisions ask; a props object once per island — and against
 *  the request's shared memo, so a props object that is a seed node costs a lookup. `memo`: the
 *  request's memo, from a caller that holds the request (the document's seed step, which runs
 *  where the installed reader finds no request); otherwise the reader's. */
export function analysis(
	value: unknown,
	memo?: MeasureMemo,
	rec: SeedRecorder | null = null
): Analysis {
	if (!is_plain(value)) {
		const own = new MeasureMemo();
		return { root: unpack(measure(value, own)), memo: own };
	}
	const hit = analysis_cache.get(value);
	if (hit) return hit;
	const shared = memo ?? memo_reader?.() ?? new MeasureMemo();
	const a: Analysis = { root: unpack(measure(value, shared, rec)), memo: shared };
	analysis_cache.set(value, a);
	return a;
}

/** The memo {@link analysis} measures `value` against: its cached analysis's, else `memo`, else
 *  the installed reader's, else a fresh one. */
export function memo_for(value: object, memo?: MeasureMemo): MeasureMemo {
	return analysis_cache.get(value)?.memo ?? memo ?? memo_reader?.() ?? new MeasureMemo();
}

/** What one walk says about a value (see {@link Measure}); `memo` as {@link analysis} takes it. */
export function analyze(value: unknown, memo?: MeasureMemo): Measure {
	return analysis(value, memo).root;
}

/**
 * WHY a tree is not JSON-exact: the path of the first leaf that disqualifies it, with what it
 * is — `config.updated (Date)`, `rows[3].price (NaN)`, `facets (Map)`, `meta (class Foo)`. A
 * separate walk on purpose (the measuring walk carries no paths); the handle runs it only for a
 * tree that left the JSON lane and only while the profiler records. `null` for a JSON tree.
 */
export function json_culprit(value: unknown, max_depth = 64): string | null {
	const seen = new Set<object>();
	const why = (v: unknown): string | null => {
		switch (typeof v) {
			case 'string':
			case 'boolean':
				return null;
			case 'number':
				if (Number.isFinite(v)) return Object.is(v, -0) ? '-0' : null;
				return Number.isNaN(v) ? 'NaN' : 'Infinity';
			case 'undefined':
				return 'undefined';
			case 'bigint':
				return 'bigint';
			case 'function':
				return 'function';
			case 'symbol':
				return 'symbol';
			default:
				return null; // object: decided by the walk
		}
	};
	const walk = (v: unknown, path: string, depth: number): string | null => {
		const leaf = why(v);
		if (leaf) return `${path || '(root)'} (${leaf})`;
		if (v === null || typeof v !== 'object') return null;
		if (v instanceof Date) return `${path || '(root)'} (Date)`;
		if (v instanceof Map) return `${path || '(root)'} (Map)`;
		if (v instanceof Set) return `${path || '(root)'} (Set)`;
		if (typeof (v as { then?: unknown }).then === 'function')
			return `${path || '(root)'} (Promise)`;
		if (!is_plain(v)) {
			const name = (Object.getPrototypeOf(v) as { constructor?: { name?: string } } | null)
				?.constructor?.name;
			return `${path || '(root)'} (class ${name || 'instance'})`;
		}
		if (!Array.isArray(v) && Object.getPrototypeOf(v) === null)
			return `${path || '(root)'} (no prototype)`;
		if (seen.has(v)) return `${path || '(root)'} (cycle)`;
		if (depth > max_depth) return null;
		seen.add(v);
		if (Array.isArray(v)) {
			for (let i = 0; i < v.length; i++) {
				if (v[i] === undefined) return `${path}[${i}] (undefined in array)`;
				const r = walk(v[i], `${path}[${i}]`, depth + 1);
				if (r) return r;
			}
		} else {
			if (Object.getOwnPropertySymbols(v).length > 0) return `${path || '(root)'} (symbol-branded)`;
			for (const key in v) {
				const c = (v as Record<string, unknown>)[key];
				if (c === undefined) continue; // an undefined PROPERTY keeps the JSON lane
				const r = walk(c, path ? `${path}.${key}` : key, depth + 1);
				if (r) return r;
			}
		}
		seen.delete(v);
		return null;
	};
	return walk(value, '', 0);
}
