// Seeded orderings of postrender's store guards. One backend (a MemoryStore); the clients over it
// hold every call for the page until the explorer moves it: a get reads (lands) at one step and
// answers at a later one, a put or an evict lands and answers at once, is refused, or never
// answers. Renders on two hosts, clears by tag, URL and prefix, posts, 2.1 s ticks, and new handles
// (the same client, or a new client to the same backend) interleave. Checked at every GET: a GET
// sent after a clear or a post answered is never served a copy rendered before it. At the end:
// every clear and post answered (no wait hangs), and past the TTL, with hung calls still hung, a
// render is stored and served (every guard ended). Pages a render did not keep are counted, never
// failed: losing a page is allowed, serving a stale one is not.
// OGYGIA_FUZZ_RUNS seeds per mode (300 by default), from OGYGIA_FUZZ_SEED (1).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MemoryStore } from '../src/memory-store.ts';
import {
	install,
	reset_for_tests,
	store_render,
	store_hit,
	enter_flight,
	invalidate,
	invalidateWhere,
	invalidate_tags,
	self_evict,
	type Runtime
} from '../src/registry.ts';
import type { PostrenderEntry, PostrenderStore } from '../src/types.ts';

const KEY = '/p/';
const TAGS = ['s:t'];
/** The page TTL, and the guards' deadline with no server set up (the longest a page can have). */
const TTL = 86_400;
const RUNS = Number(process.env.OGYGIA_FUZZ_RUNS ?? 300);
const SEED = Number(process.env.OGYGIA_FUZZ_SEED ?? 1);

const page = (html: string): PostrenderEntry => ({
	kind: 'page',
	html,
	headers: { 'content-type': 'text/html' },
	created: Date.now()
});
const html_of = (e: PostrenderEntry | null) => (e?.kind === 'page' ? e.html : null);
const gen_of = (html: string) => Number(/^g(\d+)-/.exec(html)![1]);
/** As the server half reads a hit: a copy past its TTL is a miss. */
const servable = (e: PostrenderEntry | null) =>
	e !== null && Date.now() - e.created < TTL * 1000 ? e : null;

function mulberry32(a: number) {
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** A call the explorer holds: `go` lands it and answers it (or refuses it). A get lands first, by
 *  itself (`read`), and answers at a later move. */
type Held = { op: string; read?: () => void; go: (ok: boolean) => Promise<void> };

function backend() {
	const mem = new MemoryStore();
	const held: Held[] = [];
	const hold = <T>(op: string, apply: () => Promise<T>): Promise<T> =>
		new Promise<T>((answer, refuse) => {
			held.push({
				op,
				go: async (ok) => {
					if (!ok) return refuse(new Error('ERR connection reset'));
					try {
						answer(await apply());
					} catch (e) {
						refuse(e);
					}
				}
			});
		});
	const get = (k: string): Promise<PostrenderEntry | null> =>
		new Promise((answer) => {
			let read: Promise<PostrenderEntry | null> | undefined;
			const call: Held = {
				op: 'get',
				read: () => {
					call.read = undefined;
					read = mem.get(k);
				},
				go: async () => answer(await (read ?? mem.get(k)))
			};
			held.push(call);
		});
	const client = (): PostrenderStore => ({
		get,
		put: (k, e, o) => hold('put', () => mem.put(k, e, o)),
		evict: (k) => hold('evict', () => mem.evict(k)),
		evictWhere: (f) => hold('prefix', () => mem.evictWhere(f)),
		evictByTag: (t) => hold('tag', () => mem.evictByTag(t))
	});
	return { held, client };
}

type Mode = { refuse: number; hang: number; swap: boolean };

async function explore(seed: number, mode: Mode, steps = 48) {
	reset_for_tests();
	const rnd = mulberry32(seed);
	const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
	const { held, client } = backend();
	let store = client();
	let runtime: Runtime = install({ store });
	const log: string[] = [];
	const stale: string[] = [];
	let gen = 0;
	let committed = 0;
	let n = 0;
	let lost = 0;
	const busy = new Set<string>();
	const waits: { what: string; done: boolean }[] = [];

	const render = (host: string) => {
		const f = enter_flight(KEY, host);
		if (!('opened' in f)) return;
		busy.add(host);
		const html = `g${gen}-r${++n}`;
		log.push(`render ${host} ${html}`);
		void store_render(runtime, KEY, page(html), { ttl: TTL, tags: TAGS }, f.opened).then((r) => {
			log.push(`  ${html} -> ${r}`);
			if (r !== 'kept') lost++;
			f.opened.settle({ stored: null });
			busy.delete(host);
		});
	};
	const invalidation = (kind: 'tag' | 'url' | 'prefix' | 'post') => {
		const my = ++gen;
		const wait = { what: `${kind} g${my}`, done: false };
		log.push(wait.what);
		waits.push(wait);
		const run =
			kind === 'tag'
				? invalidate_tags(TAGS, runtime)
				: kind === 'url'
					? invalidate(KEY)
					: kind === 'prefix'
						? invalidateWhere({ prefix: '/' })
						: self_evict(runtime, KEY);
		void run.then(() => {
			wait.done = true;
			committed = Math.max(committed, my);
			log.push(`  ${wait.what} answered`);
		});
	};
	const get = () => {
		const after = committed;
		log.push(`get sent (after g${after})`);
		void store_hit(runtime, KEY).then((e) => {
			const hit = html_of(servable(e));
			log.push(`  get -> ${hit} (after g${after})`);
			if (hit !== null && gen_of(hit) < after)
				stale.push(`seed ${seed}: a GET sent after g${after} answered was served ${hit}`);
		});
	};
	const move = async () => {
		if (!held.length) return;
		const i = Math.floor(rnd() * held.length);
		const call = held[i]!;
		if (call.read && rnd() < 0.5) {
			log.push('get reads');
			call.read();
			return;
		}
		held.splice(i, 1);
		const r = rnd();
		if (call.op !== 'get' && r < mode.hang) {
			log.push(`${call.op} never answers`);
			return;
		}
		const ok = call.op === 'get' || r >= mode.hang + mode.refuse;
		log.push(`${call.op} ${ok ? 'answers' : 'refused'}`);
		await call.go(ok);
	};
	const swap = () => {
		if (rnd() < 0.5) log.push('new handle, same client');
		else {
			store = client();
			log.push('new handle, new client to the same backend');
		}
		runtime = install({ store });
	};

	for (let s = 0; s < steps; s++) {
		const r = rnd();
		vi.setSystemTime(Date.now() + 1);
		if (r < 0.18) render(pick(['a', 'b'].filter((h) => !busy.has(h))) ?? 'a');
		else if (r < 0.22) invalidation('tag');
		else if (r < 0.25) invalidation('url');
		else if (r < 0.27) invalidation('prefix');
		else if (r < 0.32) invalidation('post');
		else if (r < 0.62) await move();
		else if (r < 0.69) {
			log.push('2.1 s pass');
			await vi.advanceTimersByTimeAsync(2_100);
		} else if (r < 0.73 && mode.swap) swap();
		else get();
		await vi.advanceTimersByTimeAsync(0);
	}
	// every call not hung lands and answers ok, and every deadline runs
	for (let g = 0; g < 100 && held.length; g++) {
		await held.shift()!.go(true);
		await vi.advanceTimersByTimeAsync(0);
	}
	await vi.advanceTimersByTimeAsync(3_000);
	const hung = waits.filter((w) => !w.done).map((w) => `seed ${seed}: ${w.what} never answered`);
	// past the TTL every guard has ended, hung calls or not
	await vi.advanceTimersByTimeAsync(TTL * 1000 + 1);
	const f = enter_flight(KEY, 'z');
	let bounded: string[] = [];
	if ('opened' in f) {
		const final = `g${gen}-final`;
		const done = store_render(runtime, KEY, page(final), { ttl: TTL, tags: TAGS }, f.opened);
		for (let g = 0; g < 10; g++) {
			while (held.length) await held.shift()!.go(true);
			await vi.advanceTimersByTimeAsync(0);
		}
		const r = await done;
		f.opened.settle({ stored: null });
		const hit = store_hit(runtime, KEY);
		while (held.length) await held.shift()!.go(true);
		const served = html_of(await hit);
		if (r !== 'kept' || served !== final)
			bounded = [`seed ${seed}: past the TTL a render was ${r} and a GET served ${served}`];
	}
	return { bad: [...stale, ...hung, ...bounded], log, lost };
}

const MODES: Record<string, Mode> = {
	'every call answers': { refuse: 0, hang: 0, swap: false },
	'30% refused': { refuse: 0.3, hang: 0, swap: false },
	'15% never answer, 15% refused': { refuse: 0.15, hang: 0.15, swap: false },
	'never answer, refused, and new handles': { refuse: 0.15, hang: 0.15, swap: true }
};

describe('store guards: seeded orderings', () => {
	let warn: ReturnType<typeof vi.spyOn>;
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000_000);
		warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	});
	afterEach(() => {
		warn.mockRestore();
		vi.useRealTimers();
		reset_for_tests();
	});
	for (const [name, mode] of Object.entries(MODES))
		it(`${name}: no GET after an answered clear or post is served the page from before it, no wait hangs, every guard ends by the TTL (${RUNS} seeds)`, async () => {
			const bad: string[] = [];
			let first: string[] | null = null;
			for (let i = 0; i < RUNS; i++) {
				const r = await explore(SEED + i * 7919, mode);
				if (r.bad.length && !first) first = r.log;
				bad.push(...r.bad);
			}
			expect({ bad: bad.slice(0, 5), log: first }).toEqual({ bad: [], log: null });
		}, 600_000);
});
