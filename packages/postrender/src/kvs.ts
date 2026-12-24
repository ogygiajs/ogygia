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
 *
 * @packageDocumentation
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
	/** Queues the ops that change what this process already queued: a put of the value it last
	 *  queued for that key, or a delete of a key it holds no put for, is dropped. A put given up or
	 *  dropped for a full store is forgotten, so the next offer of it queues it again (§9.6: "the
	 *  next request needing the node republishes it"). True when it queued any. */
	offer(ops: readonly KvOp[]): boolean;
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
	/** Resolves once the queue is empty and the lease let go, or the owner closed. */
	idle(): Promise<void>;
	/** What this process wrote to the store since it started: keys put or deleted, and the bytes
	 *  of its puts (key and value). */
	published(): { readonly bytes: number; readonly keys: number };
}

const LEASE_TAKEN_RETRY_MS = PUBLISH_ATTEMPT_MS / 3;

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
	const offered = new Map<string, string>();
	const sent = { bytes: 0, keys: 0 };
	const bytes_of = (s: string): number => new TextEncoder().encode(s).length;

	/** Waits `ms` (one turn at 0); at once when the owner closed (the loop then stops). */
	const tick = async (ms = 0): Promise<void> => {
		const wait = o.wait;
		if (wait !== undefined) return wait(ms);
		$await(life.task(() => new Promise<void>((r) => life.timeout(r, ms))));
	};
	const forget = (ops: readonly KvOp[]): void => {
		for (const op of ops)
			if ('put' in op && offered.get(op.put) === op.value) offered.delete(op.put);
	};
	const batch_keys = o.batchKeys ?? KVS_BATCH_KEYS;
	const lease_left = (): 'none' | 'long' | 'short' => {
		if (token === null) return 'none';
		return taken_at + PUBLISH_LEASE_SEC * 1000 - now() >= PUBLISH_ATTEMPT_MS ? 'long' : 'short';
	};
	const settle_idle = (): void => {
		if (life.closed || (queue.length === 0 && token === null))
			for (const w of idle_waiters.splice(0)) w();
	};
	life.defer(() => {
		queue = [];
		settle_idle();
	});
	const release_own_token = async (): Promise<void> => {
		const mine = token;
		token = null;
		if (mine !== null) await o.lease.delete(lease_key, mine).catch((e: unknown) => failed(e));
		run.$go('idle');
	};
	const failed = (error: unknown): void => {
		streak.once('publish', () => warn('postrender_publish_failed', { target: o.name }, error));
	};

	const next_batch_within_limits = (): QueuedOp[] => {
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
	const ops_the_store_takes = async (
		batch: readonly QueuedOp[],
		state: KvsState
	): Promise<KvOp[]> => {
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
		forget(ops.filter((op) => 'put' in op && op.put !== pointer));
		return ops.filter((op) => !('put' in op) || op.put === pointer);
	};
	const drop_batch_keeping_newer_values = (batch: readonly QueuedOp[]): void => {
		const done = new Set(batch);
		queue = queue.filter((op) => !done.has(op));
	};

	async function loop(): Promise<void> {
		if (looping) return;
		looping = true;
		try {
			for (;;) {
				if (life.closed) return;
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
						await tick(LEASE_TAKEN_RETRY_MS);
						continue;
					}
					token = mine;
					taken_at = now();
					run.$go('has');
					continue;
				}
				await tick();
				if (life.closed) return;
				if (queue.length === 0) {
					await release_own_token();
					return;
				}
				const batch = next_batch_within_limits();
				run.$go('sending');
				let state: KvsState;
				let ops: KvOp[];
				try {
					state = await o.store.describe();
					if (lease_left() !== 'long') {
						await release_own_token();
						continue;
					}
					ops = await ops_the_store_takes(batch, state);
				} catch (error) {
					run.$go('has');
					await wait_out_or_give_up(batch, error);
					continue;
				}
				let outcome: 'ok' | 'stale';
				try {
					outcome = ops.length === 0 ? 'ok' : await o.store.update(ops, state.etag);
				} catch (error) {
					run.$go('has');
					await wait_out_or_give_up(batch, error);
					continue;
				}
				run.$go('has');
				if (outcome === 'stale') continue;
				for (const op of ops) {
					sent.keys++;
					if ('put' in op) sent.bytes += bytes_of(op.put) + bytes_of(op.value);
				}
				failures = 0;
				streak.ok('publish');
				drop_batch_keeping_newer_values(batch);
			}
		} finally {
			looping = false;
			settle_idle();
		}
	}

	async function wait_out_or_give_up(batch: readonly QueuedOp[], error: unknown): Promise<void> {
		if (failures === 0) failing_since = now();
		failures++;
		const wait = backoffAfter(PUBLISH_POLICY, failures);
		if (
			failures >= PUBLISH_POLICY.attempts ||
			now() - failing_since + wait > PUBLISH_POLICY.deadline
		) {
			failed(error);
			failures = 0;
			forget(batch.filter((op): op is KvOp => !('sweep' in op)));
			drop_batch_keeping_newer_values(batch);
			return;
		}
		await tick(wait);
	}

	const start = (): void => {
		// oxlint-disable-next-line ogygia/no-silent-failures -- the loop says its own failures (postrender_publish_failed)
		void loop();
	};

	return {
		run,
		offer(ops) {
			const changed = ops.filter((op) =>
				'put' in op ? offered.get(op.put) !== op.value : offered.has(op.delete)
			);
			for (const op of changed)
				if ('put' in op) offered.set(op.put, op.value);
				else offered.delete(op.delete);
			if (changed.length === 0) return false;
			this.queue(changed);
			return true;
		},
		queue(ops) {
			if (life.closed) return;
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
			this.queue([...nodes, { put: kvs_keys.pointer(o.app), value: build8 }]);
		},
		sweep(old_build8) {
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
				if (life.closed || (queue.length === 0 && token === null && !looping)) r();
				else idle_waiters.push(r);
			}),
		published: () => ({ ...sent })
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
	readonly #groups = new Map<
		string,
		{
			route: string | null;
			readonly counts: Map<string, number>;
			readonly node_of: Map<string, string>;
			readonly by_node: Map<string, Set<string>>;
		}
	>();

	/**
	 * Notes that `resource` reads `node` at the group's prefix `at`. Returns the route node, and
	 * the resources whose exception may have changed with their nodes: `resource` itself, and
	 * when the route node moved, every resource that read the old or the new one. Each needs an
	 * exception when its node differs from the route node, and none when it agrees.
	 */
	observe(
		at: string,
		resource: string,
		node: string
	): { route: string; changed: readonly (readonly [resource: string, node: string])[] } {
		let g = this.#groups.get(at);
		if (g === undefined)
			this.#groups.set(
				at,
				(g = { route: null, counts: new Map(), node_of: new Map(), by_node: new Map() })
			);
		const before = g.node_of.get(resource);
		if (before !== node) {
			if (before !== undefined) {
				const left = (g.counts.get(before) ?? 1) - 1;
				if (left > 0) g.counts.set(before, left);
				else g.counts.delete(before);
				g.by_node.get(before)?.delete(resource);
				if (g.by_node.get(before)?.size === 0) g.by_node.delete(before);
			}
			g.counts.set(node, (g.counts.get(node) ?? 0) + 1);
			g.node_of.set(resource, node);
			let readers = g.by_node.get(node);
			if (readers === undefined) g.by_node.set(node, (readers = new Set()));
			readers.add(resource);
		}
		let route = '';
		let best = -1;
		for (const [n, c] of g.counts)
			if (c > best || (c === best && n < route)) [route, best] = [n, c];
		const changed: (readonly [string, string])[] = [[resource, node]];
		if (route !== g.route) {
			for (const n of g.route === null ? [route] : [g.route, route])
				for (const r of g.by_node.get(n) ?? []) if (r !== resource) changed.push([r, n]);
			g.route = route;
		}
		return { route, changed };
	}
}

/** One step of a page's walk as the KVS holds it: the prefix walked to it, that prefix's hashes,
 *  and the node there (an `og-vary` member, or `leaf`). */
export interface NodeStep {
	readonly prefix: Walk;
	readonly hashes: readonly string[];
	readonly node: string;
}

/**
 * What one process publishes for one app and build (§9.6): per route group and prefix, the
 * elected route node at `.r.<k>`, and an exception at `.p.<k>` for each resource whose node
 * differs from it, the route node first and then the exceptions, in one ordered list. A root
 * `leaf` is never a route node: an absent root is an empty walk. A page with no Kit route id has
 * no group the function can match, so its nodes are its own exceptions.
 */
export class RouteNodes {
	readonly #election = new Election();
	readonly #app: string;
	readonly #build8: string;

	constructor(app: string, build8: string) {
		this.#app = app;
		this.#build8 = build8;
	}

	/** The ops that publish what `resource`'s walk read, for `Publisher.offer`. */
	async ops(
		host: string,
		route_id: string | null,
		resource: string,
		steps: readonly NodeStep[]
	): Promise<KvOp[]> {
		const app = this.#app;
		const b8 = this.#build8;
		const out: KvOp[] = [];
		for (const [depth, step] of steps.entries()) {
			const exception = (r: string) =>
				kvs_keys.resource(app, b8, host, r, step.prefix, step.hashes);
			if (route_id === null) {
				if (depth > 0 || step.node !== 'leaf')
					out.push({ put: await exception(resource), value: step.node });
				continue;
			}
			const group = route_group(route_id);
			const at = `${host}\0${group}\0${edgeKey('n', '', step.prefix, step.hashes)}`;
			const { route, changed } = this.#election.observe(at, resource, step.node);
			const key = await kvs_keys.route(app, b8, host, group, step.prefix, step.hashes);
			out.push(depth === 0 && route === 'leaf' ? { delete: key } : { put: key, value: route });
			for (const [r, node] of changed)
				out.push(
					node === route ? { delete: await exception(r) } : { put: await exception(r), value: node }
				);
		}
		return out;
	}
}
