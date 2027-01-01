/**
 * A DynamoDB backend (§11.1): a table keyed by entry key, with a GSI on the resource id and one on
 * each tag, writes under a condition expression (`ifOlderThan`), the table's native TTL on an
 * `expires` attribute in epoch seconds, and a conditional-write string table for `meta`. The app
 * hands it its table's calls; the backend reaches no AWS API itself.
 *
 * @packageDocumentation
 */
import { clock } from '@ogygia/machine';
import type { Backend, MetaStore, PageEntry, VaryEntry } from '../types.ts';
import { defineBackend, expired } from './define.ts';

/** DynamoDB's largest item (400 KB), less nothing: the entry is the item. */
export const DYNAMO_MAX_VALUE_BYTES = 400_000;

/** The app's table, as the backend calls it. */
export interface DynamoTable {
	get(key: string): Promise<{ entry: VaryEntry<PageEntry> } | undefined>;
	/** A conditional put: with `ifOlderThan`, it writes only if no item is there, or the item is of
	 *  another build or host, or its `written` is below the number. False: the condition failed. */
	put(
		item: {
			key: string;
			entry: VaryEntry<PageEntry>;
			id: string;
			tags: readonly string[];
			/** Epoch seconds: the table's TTL attribute. */
			expires: number;
		},
		o: { ifOlderThan?: number }
	): Promise<boolean>;
	/** The id and tag GSIs: every item the selector names. */
	queryIds(
		sel: { ids: readonly string[] } | { idPrefix: string } | { tags: readonly string[] }
	): Promise<readonly { key: string; id: string }[]>;
	deleteKeys(keys: readonly string[]): Promise<void>;
	readonly meta: MetaStore;
}

export function dynamo(table: DynamoTable): Backend<PageEntry> {
	return defineBackend({
		name: 'dynamo',
		caps: {
			ttl: 'native',
			atomicCompare: true,
			consistency: 'strong',
			lagMs: 0,
			maxValueBytes: DYNAMO_MAX_VALUE_BYTES,
			shared: true
		},
		async get(key) {
			const e = (await table.get(key))?.entry ?? null;
			// @why DynamoDB's TTL deletes an expired item lazily, up to days later (test: test/comments-a-backends.test.ts › a DynamoDB item past its expires reads as none while the table still holds it)
			return e === null || expired(e, clock.wall()) ? null : e;
		},
		put(key, entry, o) {
			return table.put(
				{
					key,
					entry,
					id: o.id,
					tags: o.tags,
					expires: Math.ceil((clock.wall() + o.ttl) / 1000)
				},
				o.ifOlderThan === undefined ? {} : { ifOlderThan: o.ifOlderThan }
			);
		},
		async evict(sel) {
			const hits = await table.queryIds(sel);
			await table.deleteKeys(hits.map((h) => h.key));
			return [...new Set(hits.map((h) => h.id))];
		},
		meta: table.meta
	});
}
