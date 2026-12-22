/**
 * Edge purges (§12.4): one outbox per target, so one CDN being down never blocks another; batches
 * of `caps.purge.perCall`; paced to `caps.purge.perSecond`; and every purge sent twice, once now
 * and again `settledMs = maxFillMs + lagMs` later, so a refill that read origin (or a lagging
 * replica) before the evict and lands after the first purge is purged too.
 *
 * `caps.purge.perSecond` counts objects (tags or paths) per second: a batch of n waits n /
 * perSecond before the next call. A CDN that limits calls (Cloudflare) states its rate times its
 * batch size.
 */
import { clock, outbox, say, scope, type Outbox, type Scope } from '@ogygia/machine';
import { PREFIX_TAG_DEPTH, PURGE_POLICY, SAY_MAX } from './defaults.ts';
import { normalize_prefix } from './edge/key.ts';
import { warn } from './messages.ts';
import {
	app_tag,
	build_tag,
	edge_tag,
	host_tag,
	prefix_depth,
	prefix_tag,
	resource_tag,
	vary_tag
} from './tags.ts';
import { settled_ms, type BackendCaps, type EdgeTarget } from './types.ts';
import { batches } from './targets/http.ts';

/** What one target is asked to purge. */
export type EdgePurge =
	| { readonly tags: readonly string[] }
	| { readonly prefix: string; readonly host: string };

/** An evict as the page store's edge column reads it (§12.4). `resources` are the ids origin
 *  evicted, for the prefix fallback. */
export type EdgeEvict =
	| { readonly path: string; readonly hosts: readonly string[] }
	| {
			readonly prefix: string;
			readonly host: string;
			readonly resources: readonly { readonly host: string; readonly path: string }[];
	  }
	| { readonly host: string }
	| { readonly tags: readonly string[] }
	| { readonly varies: readonly string[] }
	| { readonly build: string }
	| { readonly all: string };

/** The purge one target gets for an evict, and whether it reaches only part of the selector
 *  (`postrender_prefix_purge_partial`). */
export function edge_purge_of(
	sel: EdgeEvict,
	target: EdgeTarget
): { purge: EdgePurge; partial: boolean } {
	const tags = (t: readonly string[]) => ({ purge: { tags: t }, partial: false });
	if ('path' in sel) return tags(sel.hosts.map((h) => resource_tag(h, sel.path)));
	if ('prefix' in sel) {
		const p = normalize_prefix(sel.prefix);
		if (prefix_depth(p) <= PREFIX_TAG_DEPTH) return tags([prefix_tag(p)]);
		if (target.caps.prefixPurge) return { purge: { prefix: p, host: sel.host }, partial: false };
		return {
			purge: { tags: [...new Set(sel.resources.map((r) => resource_tag(r.host, r.path)))] },
			partial: true
		};
	}
	if ('host' in sel) return tags([host_tag(sel.host)]);
	if ('tags' in sel) return tags([...new Set(sel.tags.map(edge_tag))]);
	if ('varies' in sel) return tags(sel.varies.map(vary_tag));
	if ('build' in sel) return tags([build_tag(sel.build)]);
	return tags([app_tag(sel.all)]);
}

export interface PurgeStats {
	readonly queued: number;
	readonly sent: number;
	readonly failed: number;
	/** Drain purges scheduled (a deploy's third send, §14.1). */
	readonly drains: number;
}

export interface Purger {
	/** Queues `sel` on every target, twice; with `drainMs`, a third time once that has passed (a
	 *  deploy's drain, §14.1). Resolves once queued, never once sent. */
	purge(sel: EdgeEvict, o?: { drainMs?: number }): Promise<{ partial: readonly string[] }>;
	stats(): Readonly<Record<string, PurgeStats>>;
	/** Resolves once every send queued so far settled (tests, shutdown). */
	idle(): Promise<void>;
}

export interface PurgerOptions {
	readonly edges: readonly EdgeTarget[];
	/** The origin backend's caps: its `lagMs` is part of `settledMs`. */
	readonly backend: { readonly caps: BackendCaps };
	readonly owner?: Scope;
	readonly waitUntil?: (work: Promise<unknown>) => void;
}

type Send = { readonly purge: EdgePurge; readonly round: 1 | 2 | 3 };

export function purger(o: PurgerOptions): Purger {
	const life = o.owner ?? scope();
	const said = say({ max: SAY_MAX });
	const pending = new Set<Promise<unknown>>();
	const track = (p: Promise<unknown>): void => {
		pending.add(p);
		// oxlint-disable-next-line ogygia/no-silent-failures -- a send's own failure is said by the outbox's giveUp; this only forgets the promise
		void p.finally(() => pending.delete(p));
	};
	const lanes = o.edges.map((edge) => {
		const counts = { queued: 0, sent: 0, failed: 0, drains: 0 };
		let next_at = 0;
		/** Objects sent within the last `latencyMs`, for a CDN that caps purges in progress. */
		const recent: { at: number; n: number }[] = [];
		const wait = (ms: number): Promise<void> =>
			new Promise((r) => {
				if (ms <= 0) r();
				else life.timeout(r, ms);
			});
		const send = async (item: Send): Promise<void> => {
			const n = 'tags' in item.purge ? item.purge.tags.length : 1;
			await wait(next_at - clock.mono());
			const cap = edge.caps.purge.inProgress;
			if (cap !== undefined) {
				for (;;) {
					const now = clock.mono();
					while (recent.length && now - recent[0]!.at > edge.caps.purge.latencyMs) recent.shift();
					const out = recent.reduce((s, r) => s + r.n, 0);
					if (out + n <= cap || recent.length === 0) break;
					await wait(recent[0]!.at + edge.caps.purge.latencyMs - now);
				}
			}
			next_at = clock.mono() + (n / edge.caps.purge.perSecond) * 1000;
			recent.push({ at: clock.mono(), n });
			await edge.purge(item.purge);
			counts.sent++;
		};
		const box: Outbox<Send> = outbox<Send>({
			name: `postrender purge ${edge.name}`,
			send,
			id: (item) => `${item.round}\0${JSON.stringify(item.purge)}`,
			retry: PURGE_POLICY,
			inOrder: true,
			giveUp: (item, error) => {
				counts.failed++;
				const what = 'tags' in item.purge ? item.purge.tags.join(',') : `${item.purge.prefix}*`;
				warn('postrender_purge_failed', { target: edge.name, tags: what }, error);
			},
			...(o.waitUntil === undefined ? {} : { waitUntil: o.waitUntil })
		});
		const queue = (purge: EdgePurge, drain_ms?: number): void => {
			const parts: EdgePurge[] =
				'tags' in purge
					? batches(purge.tags, edge.caps.purge.perCall).map((tags) => ({ tags }))
					: [purge];
			for (const part of parts) {
				counts.queued++;
				track(box.put({ purge: part, round: 1 }));
				// the second send, settledMs later: past every refill that began before the evict
				const later = new Promise<void>((done) => {
					life.timeout(
						() => {
							counts.queued++;
							track(box.put({ purge: part, round: 2 }));
							done();
						},
						settled_ms(edge, o.backend)
					);
				});
				track(later);
				if (drain_ms === undefined) continue;
				// the drain's send: past every copy an old instance stored while it drained
				counts.drains++;
				track(
					new Promise<void>((done) => {
						life.timeout(
							() => {
								counts.queued++;
								track(box.put({ purge: part, round: 3 }));
								done();
							},
							Math.max(drain_ms, settled_ms(edge, o.backend))
						);
					})
				);
			}
		};
		return { edge, counts, queue };
	});
	return {
		async purge(sel, opts) {
			const partial: string[] = [];
			for (const lane of lanes) {
				const { purge, partial: part } = edge_purge_of(sel, lane.edge);
				if (part && 'prefix' in sel) {
					partial.push(lane.edge.name);
					said.once(`${lane.edge.name}\0${sel.prefix}`, () =>
						warn('postrender_prefix_purge_partial', { target: lane.edge.name, prefix: sel.prefix })
					);
				}
				if ('tags' in purge && purge.tags.length === 0) continue;
				lane.queue(purge, opts?.drainMs);
			}
			return { partial };
		},
		stats: () => Object.fromEntries(lanes.map((l) => [l.edge.name, { ...l.counts }])),
		async idle() {
			while (pending.size) await Promise.allSettled(pending);
		}
	};
}

/**
 * Origin's evict, then every edge's purge (§12.4): "The edge is purged only after origin evicted,
 * so a refill never reads origin's old copy back into a purged edge." The purger sends each purge
 * twice, the second `settledMs` later: "Once a page's evict answered and its second purge landed,
 * no edge holds a copy of it from before the change, under any key."
 */
export async function evict_then_purge(
	evict: () => Promise<unknown>,
	edges: Purger,
	sel: EdgeEvict
): Promise<{ partial: readonly string[] }> {
	await evict();
	return edges.purge(sel);
}
