/**
 * THE COMMIT'S BODY: what a ticket writes once its render settled. It imports no backend type and
 * never holds the backend: it gets a {@link CommitIO} made for its one task, so a commit issues no
 * backend call once its task has ended, wherever the body was when it ended (`scope().task()`'s
 * end does not stop its code, so every `await` here is a point where it may resume late). The
 * wrapper around it (server/vary-store.ts) holds the task, says what the body could not prove, and
 * evicts again what it may have written.
 */
import { STALE, type Stale } from '@ogygia/machine';
import { vary_key } from './vary-key.ts';
import { plan, type PlannedPut } from './vary-plan.ts';
import type { Resource, VaryEntry, Walk } from '../plugin/vary.ts';

/** The body's only way to the backend, bound to its task. */
export interface CommitIO<E> {
	/** STALE without calling the backend once the task has ended; STALE too when it ended while
	 *  the read was out. */
	get(key: string): Promise<VaryEntry<E> | null | Stale>;
	meta(key: string): Promise<string | null | Stale>;
	/** Issues the put only while the task is live, checked in the same synchronous step as the
	 *  call, so no `await` sits between the check and the issue. Once the task has ended it issues
	 *  nothing and gives STALE. Every put it issues is recorded. It takes only a `PlannedPut`: what
	 *  a put carries is computed before it is issued. */
	put(p: PlannedPut<E>): Promise<boolean | Stale>;
	/** Settles when every recorded put has settled (fulfilled or rejected). */
	writes(): Promise<void>;
	/** Whether any put wrote or may have written: one resolved `true`, rejected other than with
	 *  `written: false`, or was still out when the task ended. A `false` put or a `NotWritten`
	 *  rejection does not count. The one fact the re-evict depends on. */
	readonly mayHaveWritten: boolean;
}

/** What the fence says of a ticket: unmoved, moved by an evict, or not proved either way (a mark
 *  read failed: never fresh). */
export type Fence = 'fresh' | 'moved' | 'unproved';

/** What the body needs of its ticket and store. */
export interface Commit<E> {
	readonly resource: Resource;
	/** The walk the ticket was made under. */
	readonly walk: Walk;
	/** The render's keyed varies, in first-read order (the walk's among them). */
	readonly keys: Walk;
	readonly entry: E;
	readonly tags: readonly string[];
	readonly started: number;
	/** When the render read its data: every age counts from it. */
	readonly read: number;
	readonly build: string;
	now(): number;
	/** What is left of the render's freshness: the store's ttl from its read, capped by the
	 *  earliest `changesAt` of `keys`. */
	ttl(): number;
	/** The store's own ttl from the read is not yet spent: what ended the render's freshness is a
	 *  `changesAt`, not the render's time. */
	changed(): boolean;
	/** A node's end: the store's ttl, capped by its own vary's `changesAt`. */
	node_ttl(name: string, value: string, at: number): number;
	/** The ticket's fence, its marks read through `io`. */
	fresh(io: CommitIO<E>): Promise<Fence>;
	/** An entry this build and host may use now. */
	valid(e: VaryEntry<E> | null | Stale): e is VaryEntry<E>;
}

export type BodyOut<E> =
	| {
			readonly kind: 'stored';
			readonly stored: ReadonlyMap<string, VaryEntry<E>>;
			readonly entry: E;
	  }
	| { readonly kind: 'moved' }
	/** `changed`: a `changesAt` ended it, not a slow render. */
	| { readonly kind: 'expired'; readonly changed: boolean }
	| { readonly kind: 'failed'; readonly error?: unknown };

/**
 * The commit's work: the fence and the ttl first, then the reads, then every put planned whole and
 * issued together (a leaf is reachable only once its nodes land), then, once every put settled, the
 * fence again. Writes nothing when an evict reached its resource since the ticket was made.
 */
export async function commit_body<E>(io: CommitIO<E>, c: Commit<E>): Promise<BodyOut<E>> {
	let fence = await c.fresh(io);
	if (fence === 'unproved') return { kind: 'failed' };
	if (fence === 'moved') return { kind: 'moved' };
	if (c.ttl() <= 0) return { kind: 'expired', changed: c.changed() };
	const varies: (readonly [string, string])[] = [...c.walk];
	for (const pair of c.keys) if (!varies.some(([name]) => name === pair[0])) varies.push(pair);
	// every node on the way, the walk's own too: an evict since the walk may have taken them out
	const found: (VaryEntry<E> | null)[] = [];
	for (let i = 0; i < varies.length; i++) {
		const e = await io.get(vary_key(c.resource, varies.slice(0, i)));
		if (e === STALE) return { kind: 'failed' };
		found.push(c.valid(e) ? e : null);
	}
	// again: the reads took time
	const t = c.ttl();
	if (t <= 0) return { kind: 'expired', changed: c.changed() };
	const at = c.now();
	// a node is written again when it would end before the leaf it leads to: the leaf, and its
	// stale windows, are reachable for as long as the leaf is kept
	const absent: number[] = [];
	for (let i = 0; i < found.length; i++) {
		const e = found[i]!;
		if (e === null || (e.kind === 'node' && e.expires < at + t)) absent.push(i);
	}
	const planned = plan(
		c.resource,
		varies,
		c.entry,
		absent,
		t,
		(i) => c.node_ttl(varies[i]![0], varies[i]![1], at),
		c.tags,
		c.started,
		c.read,
		at,
		c.build
	);
	const outs = await Promise.allSettled(planned.map((p) => io.put(p)));
	await io.writes();
	fence = await c.fresh(io);
	if (fence === 'unproved') return { kind: 'failed' };
	if (fence === 'moved') return { kind: 'moved' };
	const stored = new Map<string, VaryEntry<E>>();
	for (let i = 0; i < outs.length; i++) {
		const out = outs[i]!;
		if (out.status === 'rejected') return { kind: 'failed', error: out.reason };
		if (out.value === STALE) return { kind: 'failed' };
		if (out.value) stored.set(planned[i]!.key, planned[i]!.entry);
	}
	return { kind: 'stored', stored, entry: c.entry };
}
