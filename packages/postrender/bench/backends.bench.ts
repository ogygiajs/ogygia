// The page store's backends under one workload, the calls the vary store makes of them: n tagged
// leaf puts (a resource id, an app tag, a section tag), a read of each, the keys of a few ids, a
// refresh lease taken, read and let go, the size, then evicts by ids, by an id prefix and by tag.
// Run on the in-process backends (memory, and tiered: a memory tier in front of a shared one) and
// on the shared ones over in-memory servers: Valkey and Upstash over the test suite's Valkey fake
// (each script run whole, as the server runs it), Workers KV over its fake (a second write to one
// key inside a second refused), DynamoDB over a table in a map. Then the Valkey bus: evict
// messages published and heard by every subscriber.
import { bench } from '@bench/heisenbench/bench';
import { scope } from '@ogygia/machine';
import { cloudflareKv } from '../src/backends/cloudflare-kv.ts';
import { dynamo, type DynamoTable } from '../src/backends/dynamo.ts';
import { memory } from '../src/backends/memory.ts';
import { tiered } from '../src/backends/tiered.ts';
import { upstash } from '../src/backends/upstash.ts';
import { valkey, valkeyBus, type ValkeySubscriber } from '../src/backends/valkey.ts';
import type { Backend, PageEntry, VaryEntry } from '../src/types.ts';
import { fakeKv } from '../test/fake-kv.ts';
import { redisFake } from '../test/redis-fake.ts';

const T0 = Date.UTC(2026, 0, 1);

/** A clock that moves 2 s per read, so no backend waits out a key's write window. */
function stepping(): () => number {
	let t = T0;
	return () => (t += 2_000);
}

/** A stored page of `bytes` of body, as the vary store keeps one. */
const leaf = (i: number, bytes: number): VaryEntry<PageEntry> => ({
	kind: 'leaf',
	varies: [],
	value: {
		resource: `app.test\0document\0/news/s${i % 8}/story-${i}`,
		status: 200,
		headers: { 'content-type': 'text/html; charset=utf-8' },
		body: `<main>${'x'.repeat(bytes)}</main>`
	} as never,
	build: 'b1',
	host: 'app.test',
	read: T0,
	written: T0,
	expires: T0 + 86_400_000
});

/** The workload: what the vary store asks of a backend across n pages. */
async function workload(b: Backend, n: number): Promise<number> {
	let seen = 0;
	for (let i = 0; i < n; i++) {
		const id = `/news/s${i % 8}/story-${i}`;
		await b.put(`l.${i}`, leaf(i, 2_000), {
			ttl: 3_600_000,
			id,
			tags: ['og.o.app', `og.p.%2Fnews%2Fs${i % 8}`, `og.r.${i}`]
		});
	}
	for (let i = 0; i < n; i++) if ((await b.get(`l.${i}`)) !== null) seen++;
	if (b.keys) for await (const _ of b.keys('/news/s0/story-0')) seen++;
	if (await b.meta.put('lease:/news', 'holder-1', { ttl: 30, ifAbsent: true })) seen++;
	if ((await b.meta.get('lease:/news')) === 'holder-1') seen++;
	if (await b.meta.delete('lease:/news', 'holder-1')) seen++;
	if (b.size) seen += (await b.size()).entries;
	seen += (await b.evict({ ids: ['/news/s1/story-1', '/news/s2/story-2'] })).length;
	seen += (await b.evict({ idPrefix: '/news/s3/' })).length;
	seen += (await b.evict({ tags: ['og.p.%2Fnews%2Fs4'] })).length;
	seen += (await b.evict({ tags: ['og.o.app'] })).length;
	return seen;
}

const SIZE = {
	setup: () => ({ n: 40 }),
	scale: (_ctx: unknown, k: number) => ({ n: 40 * k })
};

bench(
	'memory backend: n tagged puts, reads, a lease, evicts by ids, prefix and tag',
	({ n }) => workload(memory({ maxBytes: 64 << 20, now: stepping() }), n),
	SIZE
);

bench(
	'memory backend: n puts on a store of a tenth their bytes (least recently used out), then evicts',
	async ({ n }) => {
		const b = memory({ maxBytes: Math.max(1, n / 10) * 2_200, ttl: 600 });
		return workload(b, n);
	},
	SIZE
);

bench(
	'tiered backend: a memory tier over a shared one; n puts, reads that back-fill, evicts, and the local evict the bus runs',
	async ({ n }) => {
		const base = memory({ maxBytes: 64 << 20 });
		const shared: Backend = { ...base, caps: { ...base.caps, shared: true } };
		// (a front tier of about ten pages: reads of the rest miss it and back-fill it)
		const front = memory({ maxBytes: 24_000 });
		const b = tiered([front, shared]);
		let seen = await workload(b, n);
		for (let i = 0; i < n; i++)
			await shared.put(`s.${i}`, leaf(i, 500), {
				ttl: 3_600_000,
				id: `/s/${i}`,
				tags: []
			});
		for (let i = 0; i < n; i++) if ((await b.get(`s.${i}`)) !== null) seen++;
		const local = (b as unknown as Record<symbol, (ids: readonly string[] | '*') => Promise<void>>)[
			Symbol.for('ogygia.postrender.local-evict')
		];
		await local?.(['/s/1', '/s/2']);
		await local?.('*');
		return seen;
	},
	SIZE
);

bench(
	'valkey backend: the workload over an in-memory Valkey (ioredis-style eval)',
	({ n }) => {
		const fake = redisFake(stepping());
		return workload(
			valkey({
				eval: (script: string, _nkeys: unknown, ...rest: unknown[]) => {
					const k = Number(_nkeys);
					const all = rest.map(String);
					return fake.run(script, all.slice(0, k), all.slice(k));
				}
			}),
			n
		);
	},
	SIZE
);

bench(
	'valkey backend: the workload over an in-memory Valkey (node-redis-style eval)',
	({ n }) => {
		const fake = redisFake(stepping());
		const client = {
			sAdd: async () => 0,
			eval: (script: string, o: unknown) => {
				const { keys, arguments: args } = o as { keys: string[]; arguments: string[] };
				return fake.run(script, keys, args);
			}
		};
		return workload(valkey(client), n);
	},
	SIZE
);

bench(
	'upstash backend: the workload over its REST API, answered by an in-memory Valkey',
	({ n }) => {
		const fake = redisFake(stepping());
		const send = (async (_url: string, init: RequestInit) => {
			const [, script, nkeys, ...rest] = JSON.parse(String(init.body)) as string[];
			const k = Number(nkeys);
			const result = fake.run_now(script!, rest.slice(0, k), rest.slice(k));
			return new Response(JSON.stringify({ result }), {
				headers: { 'content-type': 'application/json' }
			});
		}) as unknown as typeof fetch;
		return workload(upstash({ url: 'https://db.example.com/', token: 't', fetch: send }), n);
	},
	SIZE
);

bench(
	'cloudflare kv backend: the workload over an in-memory KV namespace',
	async ({ n }) => {
		const now = stepping();
		const owner = scope();
		try {
			return await workload(cloudflareKv(fakeKv(now), { now, owner }), n);
		} finally {
			owner.close();
		}
	},
	SIZE
);

bench(
	'tiered backend: a memory tier in front of Workers KV (key size and write rate from KV); the workload',
	async ({ n }) => {
		const now = stepping();
		const owner = scope();
		try {
			const kv = cloudflareKv(fakeKv(now), { now, owner });
			return await workload(tiered([memory({ maxBytes: 64 << 20, now }), kv]), n);
		} finally {
			owner.close();
		}
	},
	SIZE
);

/** A DynamoDB table in a map: its id and tag indexes scanned. */
function table(): DynamoTable {
	const items = new Map<
		string,
		{
			key: string;
			entry: VaryEntry<PageEntry>;
			id: string;
			tags: readonly string[];
		}
	>();
	const metas = new Map<string, string>();
	return {
		get: async (key) => items.get(key),
		put: async (item, o) => {
			const old = items.get(item.key);
			if (o.ifOlderThan !== undefined && old !== undefined && old.entry.written >= o.ifOlderThan)
				return false;
			items.set(item.key, item);
			return true;
		},
		queryIds: async (sel) =>
			[...items.values()]
				.filter((it) =>
					'ids' in sel
						? sel.ids.includes(it.id)
						: 'idPrefix' in sel
							? it.id.startsWith(sel.idPrefix)
							: it.tags.some((t) => sel.tags.includes(t))
				)
				.map((it) => ({ key: it.key, id: it.id })),
		deleteKeys: async (keys) => {
			for (const k of keys) items.delete(k);
		},
		meta: {
			get: async (k) => metas.get(k) ?? null,
			put: async (k, v, o) => {
				if (o.ifAbsent && metas.has(k)) return false;
				metas.set(k, v);
				return true;
			},
			delete: async (k, v) => {
				if (v !== undefined && metas.get(k) !== v) return false;
				return metas.delete(k);
			}
		}
	};
}

bench(
	'dynamo backend: the workload over a table in a map',
	({ n }) => workload(dynamo(table()), n),
	SIZE
);

bench(
	'valkey bus: n evict messages published, each heard by three subscribed processes',
	async ({ n }) => {
		const listeners = new Set<(channel: string, message: string) => void>();
		const client = {
			publish: async (channel: string, message: string) => {
				for (const l of listeners) l(channel, message);
				return listeners.size;
			},
			duplicate: (): ValkeySubscriber => ({
				subscribe: async () => 1,
				unsubscribe: async () => 1,
				on: (_event: 'message', l: (channel: string, message: string) => void) => listeners.add(l),
				quit: async () => 'OK'
			})
		};
		const owner = scope();
		let heard = 0;
		try {
			const bus = valkeyBus(client, { name: 'app' });
			for (let i = 0; i < 3; i++)
				bus.subscribe(() => {
					heard++;
				}, owner);
			await new Promise((r) => setTimeout(r, 0));
			for (let i = 0; i < n; i++) await bus.publish(JSON.stringify({ ids: [`/news/story-${i}`] }));
		} finally {
			owner.close();
		}
		await new Promise((r) => setTimeout(r, 0));
		return heard;
	},
	SIZE
);

bench(
	'valkey bus (node-redis-style subscriber): n evict messages published, each heard by three processes',
	async ({ n }) => {
		const listeners = new Set<(message: string, channel: string) => void>();
		const client = {
			publish: async (_channel: string, message: string) => {
				for (const l of listeners) l(message, _channel);
				return listeners.size;
			},
			duplicate: (): ValkeySubscriber & { sAdd(): Promise<number> } => ({
				sAdd: async () => 0,
				connect: async () => undefined,
				subscribe: async (_channel: string, l?: (message: string, channel: string) => void) => {
					if (l) listeners.add(l);
				},
				unsubscribe: async () => 1,
				quit: async () => 'OK'
			})
		};
		const owner = scope();
		let heard = 0;
		try {
			const bus = valkeyBus(client, { name: 'app' });
			for (let i = 0; i < 3; i++)
				bus.subscribe(() => {
					heard++;
				}, owner);
			await new Promise((r) => setTimeout(r, 0));
			for (let i = 0; i < n; i++) await bus.publish(JSON.stringify({ ids: [`/news/story-${i}`] }));
		} finally {
			owner.close();
		}
		await new Promise((r) => setTimeout(r, 0));
		return heard;
	},
	SIZE
);
