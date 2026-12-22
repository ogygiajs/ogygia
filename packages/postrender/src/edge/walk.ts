/**
 * The walk at the edge (§7.3): no recursion, one node read per step, each value from the node's
 * first source that answers. Every edge half runs this function (the CloudFront generator emits
 * the same steps as source text, tested against it).
 */
import { VID_COOKIE } from '@ogygia/core/edge-cookie';
import { h36 } from '../hash.ts';
import { boundKey, edgeKey, type Walk } from './key.ts';

export type { Walk };

export interface EdgeRequest {
	readonly host: string;
	/** The canonical path (`store_key`). */
	readonly path: string;
	/** `resourceKey(path, query after strip)`. */
	readonly resource: string;
	cookie(name: string): string | undefined;
	header(name: string): string | undefined;
}

/** A program: data for a fixed interpreter (§7.4), never evaluated code. */
export type Program = { readonly kind: string } & Readonly<Record<string, unknown>>;

export type EdgeNodeSource =
	| { readonly cookie: string }
	| { readonly header: string }
	| { readonly cookie: string; readonly entry: string; readonly revision: number }
	| { readonly pure: Program; readonly key: { readonly cookie: string; readonly mint?: MintRule } };

/** The mint rule, from origin's one `VidMint`, carried in `og-vary` (`m`, `mc`, `mv`). The edge has
 *  no mint configuration of its own. */
export interface MintRule {
	readonly days: number;
	readonly consent?: { readonly cookie: string; readonly value?: string };
}

export interface EdgeNode {
	/** The vary. */
	readonly name: string;
	/** Tried in order; none: not edge-computable. */
	readonly sources: readonly EdgeNodeSource[];
	/** `x`: base36(fnv1a32(canonical og-vary member)). */
	readonly hash: string;
	/** `og-bypass` (root node only; [] elsewhere). */
	readonly bypass: readonly string[];
}

/** null: unknown here (cold, evicted, unpublished). */
export type NodeRead = EdgeNode | 'leaf' | null;

/** Reads a node by its bounded `n.` key. */
export interface NodeSource {
	get(key: string): Promise<NodeRead>;
}

export interface EdgeHost {
	/** Ms; the platform's clock. */
	readonly now: number;
	readonly nodes: NodeSource;
	/** `bytes` random bytes as base64url, from the platform's CSPRNG. */
	random(bytes: number): string;
}

/** Runs one program for one key. A method type, so an interpreter typed for its own program
 *  (`decidePure(p: FlagProgram, …)`) fits the slot its `kind` names. */
export type Interpreter = {
	run(program: Program, key: string, now: number): string | undefined;
}['run'];

/** Reads one entry of a stored cookie at one revision (flags' `readEntry`), unverified. */
export type EntryReader = (
	cookie: string | undefined,
	entry: string,
	revision: number,
	now: number
) => string | undefined;

export interface EdgeOptions {
	readonly programs: Readonly<Record<string, Interpreter>>;
	/** By cookie name: `{ 'og-a': readEntry }`. */
	readonly entries?: Readonly<Record<string, EntryReader>>;
	/** Tracking parameters (§7.7); a `*` suffix is a prefix. */
	readonly strip?: readonly string[];
	readonly maxWalk: number;
	readonly observe?: (trace: EdgeTrace) => void;
}

export interface EdgeWalk {
	readonly walk: Walk;
	readonly hashes: readonly string[];
	/** Ended at a leaf marker. */
	readonly complete: boolean;
	readonly why: 'leaf' | 'cold' | 'no_source' | 'max_walk' | 'bypass_cookie' | 'fresh_cookie';
	readonly bypass: boolean;
	readonly vid: Vid | null;
	/** Some value came from an entry source, so the log record must carry `og-a` (§17.9). */
	readonly usedEntry: boolean;
}

export interface Vid {
	readonly value: string;
	readonly minted: boolean;
	readonly days: number;
	/** The og-vid source's mint rule holds: no consent cookie named, or it equals its value. Only
	 *  then may a log record name `value`. */
	readonly consented: boolean;
}

export type EdgeCache = 'hit' | 'stale' | 'origin' | 'bypass' | 'error';

export interface EdgeTrace {
	readonly host: string;
	readonly path: string;
	readonly rid: string | null;
	readonly cache: EdgeCache;
	readonly depth: number;
	readonly why: EdgeWalk['why'] | 'strip_conflict' | 'key_ignored' | 'throw';
	readonly granted: boolean | null;
	readonly minted: boolean;
	readonly ms: number;
}

/** The ids core accepts as a browser id (the same rule as core's request model). */
export const VID_RE: RegExp = /^[A-Za-z0-9_-]{8,64}$/;
/** Random bytes in a minted id: 16 bytes are 22 base64url characters, within `VID_RE`. */
export const VID_BYTES = 16;
/** The read-your-writes cookie (§13.5), owned by the page store's own vary owner. */
export const FRESH_COOKIE = 'og-fresh';

/** Memoised once per request: the first `get(rule)` decides; `peek()` reads it without deciding
 *  (null before). */
export interface Once<T> {
	get(rule?: MintRule): T;
	peek(): T | null;
}

export function once<T>(f: (rule?: MintRule) => T): Once<T> {
	let done = false;
	let value: T | null = null;
	return {
		get(rule) {
			if (!done) {
				value = f(rule);
				done = true;
			}
			return value as T;
		},
		peek: () => value
	};
}

const consent_holds = (req: EdgeRequest, rule: MintRule | undefined): boolean => {
	const need = rule?.consent;
	if (need === undefined) return true;
	const got = req.cookie(need.cookie);
	return got !== undefined && (need.value === undefined || got === need.value);
};

/** The cookie's id; else a fresh id when `rule` is given and its consent cookie matches; else
 *  null. Every og-vid member of one og-vary carries the same rule, so deciding at the first one
 *  decides for all. */
export function vidOf(req: EdgeRequest, host: EdgeHost, rule?: MintRule): Vid | null {
	const consented = consent_holds(req, rule);
	const sent = req.cookie(VID_COOKIE);
	if (sent !== undefined && VID_RE.test(sent))
		return { value: sent, minted: false, days: rule?.days ?? 0, consented };
	if (rule === undefined || !consented) return null;
	return { value: host.random(VID_BYTES), minted: true, days: rule.days, consented: true };
}

/** The `og-fresh` entry for one resource: its `og.r.` hash. */
export const fresh_entry = (host: string, path: string): string => h36(`${host}\0${path}`);

/** og-fresh names this resource (§13.5). */
export function freshCookieNames(req: EdgeRequest, host: string, path: string): boolean {
	const v = req.cookie(FRESH_COOKIE);
	if (v === undefined || v === '') return false;
	return v.split('.').includes(fresh_entry(host, path));
}

export async function walk(req: EdgeRequest, host: EdgeHost, o: EdgeOptions): Promise<EdgeWalk> {
	const w: [string, string][] = [];
	const hashes: string[] = [];
	// decided once, at the first og-vid source (all carry origin's one rule)
	const vid = once((rule) => vidOf(req, host, rule));
	const used = { entry: false };
	const end = (complete: boolean, why: EdgeWalk['why'], bypass = false): EdgeWalk => ({
		walk: w,
		hashes,
		complete,
		why,
		bypass,
		vid: vid.peek(),
		usedEntry: used.entry
	});
	if (freshCookieNames(req, req.host, req.path)) return end(false, 'fresh_cookie', true);
	for (let step = 0; step < o.maxWalk; step++) {
		const n = await host.nodes.get(await boundKey(edgeKey('n', req.resource, w, hashes)));
		if (n === 'leaf') return end(true, 'leaf');
		if (n === null) return end(false, 'cold');
		if (step === 0 && n.bypass.some((c) => req.cookie(c) !== undefined))
			return end(false, 'bypass_cookie', true);
		const v = value_of(n, req, vid, o, host.now, used);
		if (v === undefined) return end(false, 'no_source');
		w.push([n.name, v]);
		hashes.push(n.hash);
	}
	return end(false, 'max_walk');
}

function value_of(
	n: EdgeNode,
	req: EdgeRequest,
	vid: Once<Vid | null>,
	o: EdgeOptions,
	now: number,
	used: { entry: boolean }
): string | undefined {
	for (const s of n.sources) {
		if ('entry' in s) {
			const v = o.entries?.[s.cookie]?.(req.cookie(s.cookie), s.entry, s.revision, now);
			if (v !== undefined) {
				used.entry = true;
				return v;
			}
			// an absent entry falls through to the next source
			continue;
		}
		if ('pure' in s) {
			const run = o.programs[s.pure.kind];
			// no interpreter wired: forward, private
			if (!run) return undefined;
			// og-vid: the cookie, else minted under the rule; '' → control, exactly as origin
			const key =
				s.key.cookie === VID_COOKIE
					? (vid.get(s.key.mint)?.value ?? '')
					: (req.cookie(s.key.cookie) ?? '');
			return run(s.pure, key, now);
		}
		// '' when absent, as core's recompute
		if ('cookie' in s) return req.cookie(s.cookie) ?? '';
		return req.header(s.header) ?? '';
	}
	return undefined;
}
