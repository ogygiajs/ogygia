// A clear on the backend Valkey and Upstash share (src/backends/redis.ts) reaches exactly the pages
// it names: by tag, those whose stored copy carries that tag (#3086); by id prefix, every page
// stored under it (#3276). Over the in-memory server (test/redis-fake.ts).
import { expect, it } from 'vitest';
import { EVICT_SETS_LUA, redis_backend, type RunScript } from '../src/backends/redis.ts';
import type { Backend, PageEntry, VaryEntry } from '../src/types.ts';
import { redisFake } from './redis-fake.ts';

function setup(wrap: (run: RunScript) => RunScript = (run) => run): {
	b: Backend<PageEntry>;
	later: (ms: number) => void;
} {
	let t = Date.UTC(2026, 0, 1);
	const fake = redisFake(() => t);
	const b = redis_backend<PageEntry>({
		name: 'test valkey',
		run: wrap(fake.run),
		caps: {
			ttl: 'native',
			atomicCompare: true,
			consistency: 'strong',
			lagMs: 0,
			maxValueBytes: 1 << 20,
			shared: true
		},
		now: () => t
	});
	return {
		b,
		later: (ms) => {
			t += ms;
		}
	};
}

const entry = (): VaryEntry<PageEntry> => ({
	kind: 'leaf',
	varies: [],
	value: { resource: 'a' } as never,
	build: 'b',
	host: 'h',
	read: 1,
	written: 1,
	expires: 8e15
});

const put = (b: Backend<PageEntry>, id: string, tags: string[], ttl = 60_000) =>
	b.put(`k${id}`, entry(), { ttl, id, tags });

it('a clear by tag on Valkey and Upstash clears no page whose stored render stopped reading that source', async () => {
	const { b } = setup();
	await put(b, '/a/', ['t']);
	await b.evict({ ids: ['/a/'] });
	await put(b, '/a/', ['u']);
	await put(b, '/b/', ['t']);
	await put(b, '/b/', ['u']);
	await put(b, '/c/', ['t']);
	await put(b, '/c/', []);
	expect(await b.evict({ tags: ['t'] })).toEqual([]);
	expect(await b.get('k/a/')).not.toBeNull();
	expect(await b.get('k/b/')).not.toBeNull();
	expect(await b.get('k/c/')).not.toBeNull();
	expect([...(await b.evict({ tags: ['u'] }))].sort()).toEqual(['/a/', '/b/']);
	expect(await b.get('k/c/')).not.toBeNull();
});

it('a page stored again on Valkey and Upstash after it expired is cleared by no source only its expired copy read', async () => {
	const { b, later } = setup();
	await put(b, '/a/', ['t'], 1_000);
	await put(b, '/b/', ['t']);
	later(1_100);
	await put(b, '/a/', ['u']);
	await put(b, '/c/', ['t'], 1_000);
	await put(b, '/d/', ['t']);
	later(1_100);
	await put(b, '/c/', []);
	expect([...(await b.evict({ tags: ['t'] }))].sort()).toEqual(['/b/', '/d/']);
	expect(await b.get('k/a/')).not.toBeNull();
	expect(await b.get('k/c/')).not.toBeNull();
});

it('a clear by id on Valkey and Upstash still clears every copy filed under the id', async () => {
	const { b } = setup();
	await put(b, '/a/', ['t']);
	expect(await b.evict({ ids: ['/a/'] })).toEqual(['/a/']);
	expect(await b.get('k/a/')).toBeNull();
});

/** A backend whose next id evict lets one put of `id` land right after the evict script runs. */
function put_lands_mid_evict(id: string): Backend<PageEntry> {
	let armed = true;
	const { b } = setup((run) => async (script, keys, args) => {
		const out = await run(script, keys, args);
		if (script === EVICT_SETS_LUA && armed && keys.some((k) => k.endsWith(`i:${id}`))) {
			armed = false;
			await put(b, id, []);
		}
		return out;
	});
	return b;
}

it('a put that lands while its id is evicted stays clearable by prefix', async () => {
	const b = put_lands_mid_evict('/a/');
	await put(b, '/a/', []);
	expect(await b.evict({ ids: ['/a/'] })).toEqual(['/a/']);
	expect(await b.get('k/a/')).not.toBeNull();
	expect(await b.evict({ idPrefix: '/' })).toEqual(['/a/']);
	expect(await b.get('k/a/')).toBeNull();
});

it('a put that lands while a prefix evict clears its id stays clearable by prefix', async () => {
	const b = put_lands_mid_evict('/a/');
	await put(b, '/a/', []);
	expect(await b.evict({ idPrefix: '/' })).toEqual(['/a/']);
	expect(await b.get('k/a/')).not.toBeNull();
	expect(await b.evict({ idPrefix: '/' })).toEqual(['/a/']);
	expect(await b.get('k/a/')).toBeNull();
});

it('a prefix evict whose last batch is full lists a page stored again mid-evict once', async () => {
	const b = put_lands_mid_evict('/p/000/');
	const ids = Array.from({ length: 511 }, (_, i) => `/p/${String(i).padStart(3, '0')}/`);
	for (const id of ids) await put(b, id, []);
	const out = await b.evict({ idPrefix: '/p/' });
	expect(out.length).toBe(new Set(out).size);
	expect([...out].sort()).toEqual(ids);
});
