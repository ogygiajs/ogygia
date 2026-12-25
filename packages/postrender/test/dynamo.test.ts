// The DynamoDB backend (§11.1) against a table that keeps DynamoDB's own rules: a conditional put
// is one atomic compare, the id and tag GSIs list exactly their items, and the TTL attribute is
// epoch seconds.
import { describe, expect, it } from 'vitest';
import { backendConformance } from '../src/testing/index.ts';
import { dynamo, type DynamoTable } from '../src/backends/dynamo.ts';
import type { MetaStore, PageEntry, VaryEntry } from '../src/types.ts';

type Item = { entry: VaryEntry<PageEntry>; id: string; tags: readonly string[]; expires: number };

function fakeTable(): DynamoTable & { items: Map<string, Item> } {
	const items = new Map<string, Item>();
	const strings = new Map<string, { value: string; until: number }>();
	const live = (k: string) => {
		const v = strings.get(k);
		if (v === undefined) return null;
		if (Date.now() >= v.until) {
			strings.delete(k);
			return null;
		}
		return v.value;
	};
	const meta: MetaStore = {
		async get(k) {
			return live(k);
		},
		async put(k, value, o) {
			if (o.ifAbsent && live(k) !== null) return false;
			strings.set(k, { value, until: Date.now() + o.ttl * 1000 });
			return true;
		},
		async delete(k, if_value) {
			const v = live(k);
			if (v === null || (if_value !== undefined && v !== if_value)) return false;
			strings.delete(k);
			return true;
		}
	};
	return {
		items,
		meta,
		async get(key) {
			const it = items.get(key);
			return it === undefined ? undefined : { entry: it.entry };
		},
		async put(item, o) {
			const old = items.get(item.key)?.entry;
			if (
				o.ifOlderThan !== undefined &&
				old !== undefined &&
				old.build === item.entry.build &&
				old.host === item.entry.host &&
				old.written >= o.ifOlderThan
			)
				return false;
			items.set(item.key, {
				entry: item.entry,
				id: item.id,
				tags: item.tags,
				expires: item.expires
			});
			return true;
		},
		async queryIds(sel) {
			const out: { key: string; id: string }[] = [];
			for (const [key, it] of items) {
				const hit =
					'ids' in sel
						? sel.ids.includes(it.id)
						: 'idPrefix' in sel
							? it.id.startsWith(sel.idPrefix)
							: sel.tags.some((t) => it.tags.includes(t));
				if (hit) out.push({ key, id: it.id });
			}
			return out;
		},
		async deleteKeys(keys) {
			for (const k of keys) items.delete(k);
		}
	};
}

backendConformance(() => dynamo(fakeTable()));

describe('the DynamoDB backend', () => {
	it('writes its TTL attribute in epoch seconds from the put’s ttl in milliseconds', async () => {
		const table = fakeTable();
		const b = dynamo(table);
		const now = Date.now();
		await b.put(
			'k',
			{
				kind: 'node',
				name: 'v',
				build: 'b',
				host: 'h',
				written: now,
				expires: now + 90_000
			},
			{ ttl: 90_000, id: '/p', tags: [] }
		);
		const expires = table.items.get('k')!.expires;
		expect(expires).toBeGreaterThanOrEqual(Math.floor(now / 1000) + 90);
		expect(expires).toBeLessThanOrEqual(Math.ceil(now / 1000) + 91);
	});
});
