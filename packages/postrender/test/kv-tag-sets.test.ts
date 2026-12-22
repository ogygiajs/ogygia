// The key-value stores' tag sets under replicas that share one store (#2956): every command is
// answered when the simulation's scheduler picks it, so two puts, or a put and a tag eviction, land
// in every order a real network allows; and a command can fail after the ones before it landed.
// Whatever the order, a stored page sits in each of its tag sets, and each of those sets lives at
// least as long as the page: else an invalidation of that tag cannot reach it.
import { afterEach, describe, it, vi } from 'vitest';
import { simulate, type Sim, type SimStep } from '@ogygia/config/sim';
import type { PostrenderEntry, PostrenderStore } from '../src/types.ts';
import { ValkeyStore, type ValkeyLike } from '../src/adapters/valkey.ts';
import { UpstashStore } from '../src/adapters/upstash.ts';
import { eval_args, run_script } from './lua-fake.ts';

const page = (html: string): PostrenderEntry =>
	({
		kind: 'page',
		html,
		status: 200,
		headers: {}
	}) as unknown as PostrenderEntry;

/** One server's keyspace, without a clock: a key's TTL is the number it was last given. */
function keyspace() {
	const pages = new Map<string, string>();
	const sets = new Map<string, Set<string>>();
	const ttls = new Map<string, number>();
	const exists = (k: string) => pages.has(k) || sets.has(k);
	const ks = {
		pages,
		sets,
		ttls,
		/** The command that answers with an error, as a dropped connection would. */
		failing: null as string | null,
		/** The command after which the connection drops: it runs on the server, but its reply and
		 *  every later command's fail, until `dropped` is cleared. */
		drop_after: null as string | null,
		dropped: false,
		/** An ACL that denies scripts: EVAL answers NOPERM. */
		refuses_scripts: false,
		/** One command from a client: what the network delivers of `run`. */
		send(cmd: string, args: string[]): unknown {
			if (ks.dropped) throw new Error(`ERR ${cmd} failed: connection reset`);
			const reply = ks.run(cmd, args);
			if (cmd === ks.drop_after) {
				ks.dropped = true;
				throw new Error(`ERR ${cmd} reply lost: connection reset`);
			}
			return reply;
		},
		run(cmd: string, args: string[]): unknown {
			if (cmd === ks.failing) throw new Error(`ERR ${cmd} failed: connection reset`);
			if (cmd === 'EVAL' && ks.refuses_scripts)
				throw new Error("NOPERM User default has no permissions to run the 'eval' command");
			const [k, ...rest] = args;
			switch (cmd) {
				case 'GET':
					return pages.get(k) ?? null;
				case 'SET':
					pages.set(k, rest[0]);
					if (rest[1] === 'EX') ttls.set(k, Number(rest[2]));
					else ttls.delete(k);
					return 'OK';
				case 'DEL':
					for (const key of args) {
						pages.delete(key);
						sets.delete(key);
						ttls.delete(key);
					}
					return args.length;
				case 'SADD': {
					let set = sets.get(k);
					if (!set) sets.set(k, (set = new Set()));
					for (const m of rest) set.add(m);
					return rest.length;
				}
				case 'SREM':
					for (const m of rest) sets.get(k)?.delete(m);
					return rest.length;
				case 'SMEMBERS':
					return [...(sets.get(k) ?? [])];
				case 'TTL':
					return exists(k) ? (ttls.get(k) ?? -1) : -2;
				case 'EXPIRE':
					if (!exists(k)) return 0;
					ttls.set(k, Number(rest[0]));
					return 1;
				case 'SCAN':
					return ['0', []];
				case 'EVAL': {
					const { keys, args: argv } = eval_args(rest);
					return run_script((c, ...a) => ks.run(c, a), k, keys, argv);
				}
				default:
					throw new Error(`ERR unknown command '${cmd}'`);
			}
		}
	};
	return ks;
}
type Keyspace = ReturnType<typeof keyspace>;

/** A command sent now and answered when the scheduler picks it. */
const later = (sim: Sim, ks: Keyspace, cmd: string, args: unknown[]) =>
	sim.later(`${cmd} ${String(args[0])}`, () => ks.send(cmd, args.map(String)));

/** ioredis: lowercase commands, arguments in order. */
function ioredis(sim: Sim, ks: Keyspace): ValkeyLike {
	const send = (cmd: string, args: unknown[]) => later(sim, ks, cmd, args) as Promise<never>;
	const client = {
		get: (k: string) => send('GET', [k]),
		set: (k: string, v: string, ...args: unknown[]) => send('SET', [k, v, ...args]),
		del: (...keys: string[]) => send('DEL', keys),
		scan: (cursor: string, ...args: unknown[]) => send('SCAN', [cursor, ...args]),
		sadd: (k: string, ...members: string[]) => send('SADD', [k, ...members]),
		smembers: (k: string) => send('SMEMBERS', [k]),
		ttl: (k: string) => send('TTL', [k]),
		expire: (k: string, s: number) => send('EXPIRE', [k, s]),
		eval: (script: string, ...args: unknown[]) => send('EVAL', [script, ...args])
	};
	return client as unknown as ValkeyLike;
}

/** node-redis v4 and v5: one options object per command, camelCase set commands. */
function node_redis(sim: Sim, ks: Keyspace): ValkeyLike {
	const send = (cmd: string, args: unknown[]) => later(sim, ks, cmd, args) as Promise<never>;
	const client = {
		get: (k: string) => send('GET', [k]),
		set: (k: string, v: string, o: { EX: number }) => send('SET', [k, v, 'EX', o.EX]),
		del: (keys: string[]) => send('DEL', keys),
		scan: (cursor: string) => send('SCAN', [cursor]),
		sAdd: (k: string, m: string | string[]) => send('SADD', [k, ...[m].flat()]),
		sMembers: (k: string) => send('SMEMBERS', [k]),
		ttl: (k: string) => send('TTL', [k]),
		expire: (k: string, s: number) => send('EXPIRE', [k, s]),
		eval: (script: string, o: { keys?: string[]; arguments?: string[] }) =>
			send('EVAL', [script, o.keys?.length ?? 0, ...(o.keys ?? []), ...(o.arguments ?? [])])
	};
	return client as unknown as ValkeyLike;
}

/** Upstash's REST endpoint: a command as a JSON array, `{ result }` or `{ error }` with a 400. */
function upstash(sim: Sim, ks: Keyspace): UpstashStore {
	sim.fetch(async (request) => {
		const [cmd, ...args] = (await request.json()) as string[];
		try {
			return Response.json({ result: ks.send(cmd, args) });
		} catch (error) {
			return Response.json({ error: (error as Error).message }, { status: 400 });
		}
	});
	return new UpstashStore({ url: 'https://kv.example.com', token: 't' });
}

const STORES: [string, (sim: Sim, ks: Keyspace) => PostrenderStore][] = [
	['valkey over ioredis', (sim, ks) => new ValkeyStore(ioredis(sim, ks))],
	['valkey over node-redis', (sim, ks) => new ValkeyStore(node_redis(sim, ks))],
	['upstash', upstash]
];

/** The rule: each page stored is in each of its tag sets, which outlive it (no TTL is forever). */
function indexed(ks: Keyspace, pages: Record<string, string[]>): () => string | null {
	return () => {
		for (const [path, tags] of Object.entries(pages)) {
			const key = `og:a:${path}`;
			if (!ks.pages.has(key)) continue;
			const page_ttl = ks.ttls.get(key) ?? Infinity;
			for (const tag of tags) {
				const set = `og:t:${tag}`;
				if (!ks.sets.get(set)?.has(path)) return `${path} is stored but not in tag set ${tag}`;
				const set_ttl = ks.ttls.get(set) ?? Infinity;
				if (set_ttl < page_ttl)
					return `tag set ${tag} expires in ${set_ttl} s, before ${path} (${page_ttl} s)`;
			}
		}
		return null;
	};
}

/** A write that must succeed: its failure breaks the run, so no rule holds just by storing nothing. */
const lands = (sim: Sim, label: string, write: () => Promise<unknown>): SimStep => [
	label,
	() =>
		write().catch((error: Error) => sim.broke('every write lands', `${label}: ${error.message}`))
];

afterEach(() => vi.unstubAllGlobals());

describe.each(STORES)('%s: tag sets shared by replicas', (_name, make) => {
	it('a tag set lives as long as the longest-lived page in it, whatever order two puts land in', async () => {
		await simulate.check([], async (sim) => {
			const ks = keyspace();
			const store = make(sim, ks);
			sim.finally('pages are indexed', indexed(ks, { '/a': ['T'], '/b': ['T'] }));
			await sim.play([
				lands(sim, 'put /a for 100 s', () => store.put('/a', page('a'), { ttl: 100, tags: ['T'] })),
				lands(sim, 'put /b for 50 s', () => store.put('/b', page('b'), { ttl: 50, tags: ['T'] }))
			]);
		});
	});

	it('a page stored while its tag is being evicted stays in the tag set', async () => {
		await simulate.check([], async (sim) => {
			const ks = keyspace();
			const store = make(sim, ks);
			sim.finally('pages are indexed', indexed(ks, { '/fresh': ['T'] }));
			await sim.play([
				lands(sim, 'evict tag T', () => store.evictByTag!('T')),
				lands(sim, 'put /fresh', () =>
					store.put('/fresh', page('rendered'), { ttl: 100, tags: ['T'] })
				)
			]);
		});
	});

	it('a page stored twice with other tags is filed under exactly the tags of the copy that stays, whatever order the puts land in', async () => {
		await simulate.check([], async (sim) => {
			const ks = keyspace();
			const store = make(sim, ks);
			sim.finally('the page is filed under exactly what it read', () => {
				const raw = ks.pages.get('og:a:/a');
				if (raw === undefined) return 'no copy of /a is stored';
				const read = (JSON.parse(raw) as { html: string }).html;
				for (const tag of ['T', 'U'])
					if ((tag === read) !== Boolean(ks.sets.get(`og:t:${tag}`)?.has('/a')))
						return `the copy that read ${read} is ${tag === read ? 'not ' : ''}filed under ${tag}`;
				return null;
			});
			await sim.play([
				lands(sim, 'put /a reading T', () => store.put('/a', page('T'), { ttl: 100, tags: ['T'] })),
				lands(sim, 'put /a reading U', () => store.put('/a', page('U'), { ttl: 100, tags: ['U'] }))
			]);
		});
	});

	it('a put whose tag write fails leaves no page an invalidation cannot reach', async () => {
		await simulate.check([], async (sim) => {
			const ks = keyspace();
			ks.failing = 'SADD';
			const store = make(sim, ks);
			sim.finally('pages are indexed', indexed(ks, { '/a': ['T', 'U'] }));
			let failed = '';
			sim.finally('the put fails with the tag write', () =>
				failed.includes('SADD failed')
					? null
					: `the put ${failed ? `failed: ${failed}` : 'resolved'}`
			);
			await sim.play([
				[
					'put /a',
					() =>
						store.put('/a', page('a'), { ttl: 100, tags: ['T', 'U'] }).catch((error: Error) => {
							failed = error.message;
						})
				]
			]);
		});
	});

	it('a tag eviction whose connection drops after the take leaves no tagged page stored', async () => {
		await simulate.check([], async (sim) => {
			const ks = keyspace();
			for (const path of ['/a', '/b']) {
				ks.pages.set(`og:a:${path}`, JSON.stringify(page(path)));
				ks.ttls.set(`og:a:${path}`, 100);
			}
			ks.sets.set('og:t:T', new Set(['/a', '/b']));
			ks.ttls.set('og:t:T', 100);
			ks.drop_after = 'EVAL';
			const store = make(sim, ks);
			sim.finally('no page of tag T is left stored', () => {
				const left = ['/a', '/b'].filter((path) => ks.pages.has(`og:a:${path}`));
				return left.length ? `${left.join(', ')} stored after evicting T twice` : null;
			});
			await sim.play([
				[
					'evict tag T, then again once the connection is back',
					async () => {
						// oxlint-disable-next-line ogygia/no-silent-failures -- the first eviction is meant to fail: the connection drops
						await store.evictByTag!('T').catch(() => {});
						ks.dropped = false;
						ks.drop_after = null;
						await store.evictByTag!('T');
					}
				]
			]);
		});
	});

	it('a server that refuses scripts stores nothing and says scripts are needed', async () => {
		await simulate.check([], async (sim) => {
			const ks = keyspace();
			ks.refuses_scripts = true;
			const store = make(sim, ks);
			let failed = '';
			sim.finally('nothing is stored', () =>
				ks.pages.size || ks.sets.size
					? `stored ${[...ks.pages.keys(), ...ks.sets.keys()].join(', ')}`
					: null
			);
			sim.finally('the put says scripts are needed', () =>
				failed.includes('permission to run Lua scripts') && failed.includes('NOPERM')
					? null
					: `the put ${failed ? `failed: ${failed}` : 'resolved'}`
			);
			await sim.play([
				[
					'put /a',
					() =>
						store.put('/a', page('a'), { ttl: 100, tags: ['T'] }).catch((error: Error) => {
							failed = error.message;
						})
				]
			]);
		});
	});
});

describe.each([
	['ioredis', ioredis],
	['node-redis', node_redis]
])('valkey over %s without eval', (_name, client) => {
	it('stores nothing and says the client needs eval', async () => {
		await simulate.check([], async (sim) => {
			const ks = keyspace();
			const no_eval = client(sim, ks);
			Reflect.deleteProperty(no_eval, 'eval');
			const store = new ValkeyStore(no_eval);
			let failed = '';
			sim.finally('nothing is stored', () => (ks.pages.size ? 'a page was stored' : null));
			sim.finally('the put names eval', () =>
				failed.includes('valkey client has no eval')
					? null
					: `the put ${failed ? `failed: ${failed}` : 'resolved'}`
			);
			await sim.play([
				[
					'put /a',
					() =>
						store.put('/a', page('a'), { ttl: 100, tags: ['T'] }).catch((error: Error) => {
							failed = error.message;
						})
				]
			]);
		});
	});
});
