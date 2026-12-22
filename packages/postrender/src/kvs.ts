/**
 * Node publication to a CloudFront KeyValueStore (§9.6). Each process keeps an ordered queue of
 * ops, deduped by key (a newer value replaces a queued one in place). To send, it takes the
 * publish lease in the lease store's `meta` (`ifAbsent`, a fresh token per take), reads the
 * store's ETag, checks that enough of its lease is left, and sends one batch with `If-Match`. It
 * releases its own token when its queue is empty. The design is KvsPublish
 * (internal/formal/designs/KvsPublish.tla), driven along by test/formal-kvs-publish-rig.ts.
 *
 * Keys, all in the target's one store and under the app's name: `<app>.b` (the build pointer),
 * `<app>.n.<build8>.r.<k>` (route nodes), `<app>.n.<build8>.p.<k>` (per-resource exceptions).
 */
import { backoffAfter, clock, random, say, scope, type Run, type Scope } from '@ogygia/machine';
import {
	KVS_HEADROOM_BYTES,
	PUBLISH_ATTEMPT_MS,
	PUBLISH_LEASE_SEC,
	PUBLISH_POLICY,
	SAY_MAX
} from './defaults.ts';
import { bound_to, edgeKey, type Walk } from './edge/key.ts';
import { base64url } from './hash.ts';
import { warn } from './messages.ts';
import {
	KVS_BATCH_BYTES,
	KVS_BATCH_KEYS,
	KVS_STORE_BYTES,
	kv_op_fits,
	type KvsState
} from './targets/kvs-limits.ts';
import type { KvOp, MetaStore } from './types.ts';

/** The store a publisher writes (the CloudFront target's KVS calls). */
export interface KvsStore {
	describe(): Promise<KvsState>;
	update(ops: readonly KvOp[], etag: string): Promise<'ok' | 'stale'>;
	list(prefix: string): AsyncIterable<string>;
}

/** One queued op: a put or a delete of a key, or the sweep of every key under a build's prefix
 *  (listed when its batch is sent). */
export type QueuedOp = KvOp | { readonly sweep: string };

const op_key = (op: QueuedOp): string => {
	if ('sweep' in op) return `\0sweep:${op.sweep}`;
	return 'put' in op ? op.put : op.delete;
};

/** The KVS keys of one app (§9.6). */
export const kvs_keys = {
	pointer: (app: string): string => `${app}.b`,
	nodes: (app: string, build8: string): string => `${app}.n.${build8}.`,
	async route(
		app: string,
		build8: string,
		host: string,
		route_group: string,
		prefix: Walk,
		hashes: readonly string[]
	): Promise<string> {
		const head = `${app}.n.${build8}.r.`;
		return (
			head +
			(await bound_to(
				`${host}\0${route_group}\0${edgeKey('n', '', prefix, hashes)}`,
				512 - head.length
			))
		);
	},
	async resource(
		app: string,
		build8: string,
		host: string,
		resource: string,
		prefix: Walk,
		hashes: readonly string[]
	): Promise<string> {
		const head = `${app}.n.${build8}.p.`;
		return (
			head +
			(await bound_to(`${host}\0${edgeKey('n', resource, prefix, hashes)}`, 512 - head.length))
		);
	}
};

/** A Kit route id with its param matchers and names erased: `/p/[id=integer]` and `/p/[slug]` are
 *  one group, `/p/[]`. The CloudFront function cannot run `src/params/*`, so it matches groups. */
export function route_group(route_id: string): string {
	return route_id
		.replace(/\[\[[^\]]*\]\]/g, '[[]]')
		.replace(/\[\.\.\.[^\]]*\]/g, '[...]')
		.replace(/\[(?!\[|\.\.\.|\])[^\]]*\]/g, '[]');
}

const PUBLISHER_STEPS = {
	idle: ['has'],
	has: ['sending', 'idle'],
	sending: ['has', 'idle']
} as const;
type PUBLISHER_STATES = { idle: {}; has: {}; sending: {} };
/** One process's publisher: idle, holding the lease, or sending a batch. */
export type PublisherRun = Run<PUBLISHER_STATES, typeof PUBLISHER_STEPS>;
const PUBLISHER = $machine<PUBLISHER_STATES>()({
	name: 'postrender kvs publisher',
	initial: 'idle',
	steps: PUBLISHER_STEPS
});

export interface PublisherOptions {
	readonly name: string;
	readonly app: string;
	readonly store: KvsStore;
	/** The lease store's `meta`: shared and atomic (checked where the target is made). */
	readonly lease: MetaStore;
	readonly owner?: Scope;
	readonly now?: () => number;
	/** The store's size limit (`caps.kvBytes`). */
	readonly kvBytes?: number;
	/** Keys per batch; default `KVS_BATCH_KEYS` (the rig sends one op per batch, as its design). */
	readonly batchKeys?: number;
	/** How the publisher waits `ms` (one turn at 0); default a timer its owner holds. */
	readonly wait?: (ms: number) => Promise<void>;
}

export interface Publisher {
	readonly run: PublisherRun;
	/** Queues ops, in order; a queued op of the same key is replaced in place. */
	queue(ops: readonly QueuedOp[]): void;
	/** A deploy (§14): the new build's nodes, then the pointer. */
	deploy(build8: string, nodes: readonly KvOp[]): void;
	/** After the drain: the old build's keys are deleted (§9.6). */
	sweep(old_build8: string): void;
	/**
	 * The repair a request shows (§9.6): `edge` is the node the edge read at a key (null: none),
	 * `origin` what origin's walk reads there (a member, `leaf`, or null where origin's walk
	 * ended before this key). Stopped short (the edge read less) and went deeper (the edge read a
	 * node where origin reads none, or the leaf) are both repaired. "A node an edge reads that
	 * disagrees with origin's walk is repaired on the request that shows it, whether the edge
	 * stopped short of origin's walk or went deeper."
	 */
	repair(key: string, edge: string | null, origin: string | null): void;
	/** The keys and values queued, in order (explain, tests). */
	queued(): readonly QueuedOp[];
	/** Whether this process holds the lease with at least `PUBLISH_ATTEMPT_MS` of it left. */
	leaseLeft(): 'none' | 'long' | 'short';
	/** Resolves once the queue is empty and the lease let go. */
	idle(): Promise<void>;
}

export const LEASE_KEY = (app: string): string => `og.kvs.${app}`;

/**
 * Makes one process's publisher. "No node put the publisher counted as done is lost to a
 * concurrent writer: every write carries the store's ETag, and a stale one is read again and
 * retried." "One process in one region writes the store at a time while it holds the publish
 * lease, so writers never retry against each other."
 */
export function publisher(o: PublisherOptions): Publisher {
	const life = o.owner ?? scope();
	const now = o.now ?? (() => clock.wall());
	const run: PublisherRun = $machine.$run(PUBLISHER);
	const lease_key = LEASE_KEY(o.app);
	const streak = say({ max: SAY_MAX });
	const full = say({ max: 1 });
	const limit = (o.kvBytes ?? KVS_STORE_BYTES) - KVS_HEADROOM_BYTES;
	let queue: QueuedOp[] = [];
	let token: string | null = null;
	let taken_at = 0;
	let looping = false;
	let failures = 0;
	let failing_since = 0;
	const idle_waiters: (() => void)[] = [];

	const tick = (ms = 0): Promise<void> =>
		o.wait
			? o.wait(ms)
			: new Promise((r) => {
					life.timeout(r, ms);
				});
	const batch_keys = o.batchKeys ?? KVS_BATCH_KEYS;
	const lease_left = (): 'none' | 'long' | 'short' => {
		if (token === null) return 'none';
		return taken_at + PUBLISH_LEASE_SEC * 1000 - now() >= PUBLISH_ATTEMPT_MS ? 'long' : 'short';
	};
	const settle_idle = (): void => {
		if (queue.length === 0 && token === null) for (const w of idle_waiters.splice(0)) w();
	};
	/** "One process … writes the store at a time": the release deletes only its own token. */
	const release = async (): Promise<void> => {
		const mine = token;
		token = null;
		if (mine !== null) await o.lease.delete(lease_key, mine).catch((e: unknown) => failed(e));
		run.$go('idle');
	};
	const failed = (error: unknown): void => {
		streak.once('publish', () => warn('postrender_publish_failed', { target: o.name }, error));
	};

	/** The next batch: at most `KVS_BATCH_KEYS` keys and `KVS_BATCH_BYTES`, ops checked first. */
	const next_batch = (): QueuedOp[] => {
		const out: QueuedOp[] = [];
		let bytes = 0;
		for (const op of queue) {
			if ('sweep' in op) {
				if (out.length === 0) out.push(op);
				break;
			}
			const size = new TextEncoder().encode(JSON.stringify(op)).length;
			if (out.length >= batch_keys || bytes + size > KVS_BATCH_BYTES) break;
			out.push(op);
			bytes += size;
		}
		return out;
	};
	/** The batch's ops as the store takes them: a sweep listed into deletes; puts dropped when the
	 *  store is near full (deletes and the pointer always go). */
	const expand = async (batch: readonly QueuedOp[], state: KvsState): Promise<KvOp[]> => {
		const ops: KvOp[] = [];
		for (const op of batch) {
			if ('sweep' in op) {
				for await (const key of o.store.list(op.sweep)) ops.push({ delete: key });
			} else ops.push(op);
		}
		const pointer = kvs_keys.pointer(o.app);
		const added = ops.reduce(
			(n, op) => n + ('put' in op ? new TextEncoder().encode(op.put + op.value).length : 0),
			0
		);
		if (state.bytes + added <= limit) return ops;
		full.once('full', () => warn('postrender_kvs_full', { target: o.name }));
		return ops.filter((op) => !('put' in op) || op.put === pointer);
	};
	/** Drops the sent ops from the queue (a newer value queued since stays). */
	const sent = (batch: readonly QueuedOp[]): void => {
		const done = new Set(batch);
		queue = queue.filter((op) => !done.has(op));
	};

	async function loop(): Promise<void> {
		if (looping) return;
		looping = true;
		try {
			for (;;) {
				if (run.$kind === 'idle') {
					if (queue.length === 0) return;
					const mine = base64url(random.bytes(16));
					let got = false;
					try {
						got = await o.lease.put(lease_key, mine, { ttl: PUBLISH_LEASE_SEC, ifAbsent: true });
					} catch (error) {
						failed(error);
					}
					if (!got) {
						// another process holds it: try again once a little of its lease has passed
						await tick(PUBLISH_ATTEMPT_MS / 3);
						continue;
					}
					token = mine;
					taken_at = now();
					run.$go('has');
					continue;
				}
				// holding the lease: one turn before each decision, so ops queued meanwhile join
				await tick();
				if (queue.length === 0) {
					await release();
					return;
				}
				const batch = next_batch();
				run.$go('sending');
				let state: KvsState;
				let ops: KvOp[];
				try {
					state = await o.store.describe();
					// before each attempt: enough of the lease is left, else let it go and take it again
					if (lease_left() !== 'long') {
						await release();
						continue;
					}
					ops = await expand(batch, state);
				} catch (error) {
					run.$go('has');
					await gave_up(batch, error);
					continue;
				}
				let outcome: 'ok' | 'stale';
				try {
					outcome = ops.length === 0 ? 'ok' : await o.store.update(ops, state.etag);
				} catch (error) {
					run.$go('has');
					await gave_up(batch, error);
					continue;
				}
				run.$go('has');
				// a 409: the ETag moved; read again and retry, never counted done
				if (outcome === 'stale') continue;
				failures = 0;
				streak.ok('publish');
				sent(batch);
			}
		} finally {
			looping = false;
			settle_idle();
		}
	}

	/** A failed attempt: waited out by `PUBLISH_POLICY`, or given up (said; the next request that
	 *  shows the node repairs it). True when given up. */
	async function gave_up(batch: readonly QueuedOp[], error: unknown): Promise<boolean> {
		if (failures === 0) failing_since = now();
		failures++;
		const wait = backoffAfter(PUBLISH_POLICY, failures);
		if (
			failures >= PUBLISH_POLICY.attempts ||
			now() - failing_since + wait > PUBLISH_POLICY.deadline
		) {
			failed(error);
			failures = 0;
			sent(batch);
			return true;
		}
		await tick(wait);
		return false;
	}

	const start = (): void => {
		// oxlint-disable-next-line ogygia/no-silent-failures -- the loop says its own failures (postrender_publish_failed)
		void loop();
	};

	return {
		run,
		queue(ops) {
			for (const op of ops) {
				if (!('sweep' in op) && !kv_op_fits(op)) {
					warn('postrender_node_too_large', { target: o.name, resource: op_key(op) });
					continue;
				}
				const k = op_key(op);
				const at = queue.findIndex((q) => op_key(q) === k);
				if (at < 0) queue.push(op);
				else queue[at] = op;
			}
			start();
		},
		deploy(build8, nodes) {
			// "The pointer moves to a new build only after the nodes queued for that build before it
			// are published": they are queued first, and the queue is sent in order.
			this.queue([...nodes, { put: kvs_keys.pointer(o.app), value: build8 }]);
		},
		sweep(old_build8) {
			// "The old build's nodes are deleted after the deploy drain, and the sweep never reaches
			// a node of the build the pointer names": keys are scoped by build8, a hash.
			this.queue([{ sweep: kvs_keys.nodes(o.app, old_build8) }]);
		},
		repair(key, edge, origin) {
			if (edge === origin) return;
			if (origin === null) this.queue([{ delete: key }]);
			else this.queue([{ put: key, value: origin }]);
		},
		queued: () => [...queue],
		leaseLeft: lease_left,
		idle: () =>
			new Promise<void>((r) => {
				if (queue.length === 0 && token === null && !looping) r();
				else idle_waiters.push(r);
			})
	};
}

/**
 * The route node election (§9.6): per route group and prefix, the most frequent node among the
 * group's observed resources, ties broken by the lowest value, so an outlier observed first
 * never makes every later resource an exception. Counts live in the process (a new lease holder
 * starts from zero, which costs exceptions until the majority is learned again, never a wrong
 * page).
 */
export class Election {
	readonly #counts = new Map<string, Map<string, number>>();
	readonly #seen = new Map<string, Map<string, string>>();

	/** Notes that `resource` reads `node` at the group's prefix `at`; returns the route node and
	 *  the resources whose node differs from it (each needs an exception). */
	observe(
		at: string,
		resource: string,
		node: string
	): { route: string; exceptions: readonly string[] } {
		const counts = this.#counts.get(at) ?? new Map<string, number>();
		const seen = this.#seen.get(at) ?? new Map<string, string>();
		this.#counts.set(at, counts);
		this.#seen.set(at, seen);
		const before = seen.get(resource);
		if (before !== node) {
			if (before !== undefined) counts.set(before, (counts.get(before) ?? 1) - 1);
			counts.set(node, (counts.get(node) ?? 0) + 1);
			seen.set(resource, node);
		}
		let route = '';
		let best = -1;
		for (const [n, c] of counts) if (c > best || (c === best && n < route)) [route, best] = [n, c];
		return { route, exceptions: [...seen].filter(([, n]) => n !== route).map(([r]) => r) };
	}
}
