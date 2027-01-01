// The simulator's own pieces keep their promise: one seed, one run.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFile as readFileCallback, rmSync, writeFileSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hash, rng } from '../src/rng.ts';
import { Loop } from '../src/loop.ts';
import { HOST_FILE_WORK } from '../src/host-io.ts';
import { platform, install, EPOCH } from '../src/platform.ts';
import {
	client_address,
	Network,
	note_answering,
	STREAM_QUIET_MS,
	type FaultClass
} from '../src/network.ts';
import { noted } from '@ogygia/machine';

describe('rng', () => {
	it('gives the same stream for the same seed, and a fork by name is its own stream', () => {
		const a = rng(7);
		const b = rng(7);
		const xs = Array.from({ length: 50 }, () => a.int(1000));
		expect(Array.from({ length: 50 }, () => b.int(1000))).toEqual(xs);
		// drawing from one fork does not move another
		const c = rng(7);
		const net = c.fork('net');
		c.fork('loop').float();
		expect(net.float()).toBe(rng(7).fork('net').float());
	});

	const draws = (r: ReturnType<typeof rng>): number[] =>
		Array.from({ length: 8 }, () => r.int(2 ** 30));

	it('a fork of a fork depends on the order of the names (#2962)', () => {
		expect(draws(rng(7).fork('net').fork('loop'))).not.toEqual(
			draws(rng(7).fork('loop').fork('net'))
		);
	});

	it('forking the same name twice does not give back the parent stream (#2962)', () => {
		expect(draws(rng(7).fork('net').fork('net'))).not.toEqual(draws(rng(7)));
	});

	it('two seeds whose names cancel each other under XOR still give different streams (#2962)', () => {
		const net = hash('net');
		const loop = hash('loop');
		const other = (7 ^ net ^ loop) >>> 0;
		expect(other).not.toBe(7);
		expect(draws(rng(7).fork('net'))).not.toEqual(draws(rng(other).fork('loop')));
	});
});

describe('a settle', () => {
	it('that gives up says when and what it waited on, after real time, never a count of turns (run 43426260639: a page load went on without its file read, silently)', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'settle-'));
		const fifo = join(dir, 'fifo');
		execFileSync('mkfifo', [fifo]);
		const loop = new Loop(rng(1), { settle_ms: 100 });
		// (a FIFO's open waits until a writer comes: a file request that stays in flight)
		const reading = open(fifo, 'r');
		try {
			const t0 = performance.now();
			await loop.settle();
			expect(performance.now() - t0).toBeGreaterThanOrEqual(100);
			expect(loop.stalls).toBe(1);
			expect(loop.stalled).toEqual([{ at: 0, waiting: ['FSReqPromise', 'host file read'] }]);
		} finally {
			const writer = await open(fifo, 'w');
			await (await reading).close();
			await writer.close();
			rmSync(dir, { recursive: true, force: true });
		}
		await loop.settle();
		expect(loop.stalls).toBe(1);
	});

	it('waits for a whole-file read the host does not list (Linux lists no request for readFile: /mixed’s load read package.json, the loop ran on to the 300 s navigation deadline, #1986)', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'settle-'));
		const file = join(dir, 'big');
		writeFileSync(file, Buffer.alloc(32 * 1024 * 1024, 120));
		const loop = new Loop(rng(1));
		try {
			const read: string[] = [];
			void readFile(file, 'utf8').then(() => read.push('promise'));
			readFileCallback(file, () => read.push('callback'));
			await loop.settle();
			expect(read.sort()).toEqual(['callback', 'promise']);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('is not held by a file call that threw before it started (its callback never runs)', async () => {
		const before = HOST_FILE_WORK.in_flight;
		expect(() => readFileCallback(undefined as unknown as string, () => {})).toThrow();
		expect(HOST_FILE_WORK.in_flight).toBe(before);
	});
});

describe('the loop and a realm platform', () => {
	it('runs timers in due order, equal ones in the order they were set, on virtual time', async () => {
		const loop = new Loop(rng(1));
		const p = platform({ name: 'tab-1', loop, rng: rng(1) });
		const seen: string[] = [];
		p.setTimeout(() => seen.push('b'), 20);
		p.setTimeout(() => seen.push('a'), 10);
		p.setTimeout(() => seen.push('a2'), 10);
		const id = p.setTimeout(() => seen.push('never'), 15);
		p.clearTimeout(id);
		await loop.run();
		expect(seen).toEqual(['a', 'a2', 'b']);
		expect(loop.now).toBe(20);
		expect(p.Date.now()).toBe(EPOCH + 20);
		expect(p.performance!.now()).toBe(20);
		expect(p.outstanding()).toBe(0);
	});

	it('a skewed realm reads a skewed wall clock and an unskewed monotonic one', () => {
		const loop = new Loop(rng(1));
		const p = platform({ name: 'server-1', loop, rng: rng(1), skew: -3000 });
		expect(p.Date.now()).toBe(EPOCH - 3000);
		expect(new (p.Date as DateConstructor)().getTime()).toBe(EPOCH - 3000);
		expect(p.performance!.now()).toBe(0);
	});

	it('interleaves realms by the seed, and the same seed interleaves them the same way', async () => {
		const order = async (seed: number) => {
			const loop = new Loop(rng(seed));
			const seen: string[] = [];
			for (const name of ['tab-1', 'tab-2', 'tab-3']) {
				const p = platform({ name, loop, rng: rng(seed) });
				p.setTimeout(() => seen.push(name), 5);
			}
			await loop.run();
			return seen.join(',');
		};
		expect(await order(3)).toBe(await order(3));
		const orders = new Set<string>();
		for (let s = 0; s < 40; s++) orders.add(await order(s));
		expect(orders.size).toBeGreaterThan(1);
	});
});

describe('a page request', () => {
	it("is not a file, Kit's remote functions, nor a region's answer, ogygia's or federation's", async () => {
		const { is_page_path } = await import('../src/world.ts');
		expect(['/', '/p4', '/p4/__data.json', '/peer/q0'].every(is_page_path)).toBe(true);
		for (const p of [
			'/_app/immutable/chunks/a.js',
			'/_app/remote/x/held1',
			'/__ogygia__',
			'/og/frag',
			'/og/fragment/page'
		])
			expect(is_page_path(p)).toBe(false);
	});
});

describe('the network', () => {
	const run = async (seed: number, faults: FaultClass[]) => {
		const loop = new Loop(rng(seed));
		const net = new Network({
			loop,
			rng: rng(seed),
			faults: new Set(faults),
			rates: { drop: 0.3, cut: 0.3 }
		});
		const out: string[] = [];
		for (let i = 0; i < 6; i++)
			net
				.send(
					'tab-1',
					new Request(`https://app.test/r/${i}`),
					async (r) => new Response(`answer ${new URL(r.url).pathname}`)
				)
				.then((res) => res.text())
				.then(
					(t) => out.push(t),
					(e: Error) => out.push(`failed ${e.message}`)
				);
		await loop.run();
		return { out, log: loop.log.join('\n') };
	};

	it("a request's fate is its own: other requests sent before it do not move its delays or faults", async () => {
		// (one shared stream once drew every request's fate in order, so a page that made one more
		// request moved every later one, and a saved plan stopped reaching its step on main)
		const fate = async (seed: number, before: string[]) => {
			const loop = new Loop(rng(seed));
			const net = new Network({
				loop,
				rng: rng(seed),
				faults: new Set(['delay', 'reorder', 'drop', 'cut', 'tamper', 'stall', 'duplicate']),
				rates: { drop: 0.2, cut: 0.2, tamper: 0.2, stall: 0.2, duplicate: 0.2 }
			});
			for (const p of before)
				void net
					.send('tab-1#1', new Request(`https://app.test${p}`), async () => new Response('other'))
					.then((r) => r.text())
					.catch(() => {});
			let got = '';
			void net
				.send(
					'tab-1#1',
					new Request('https://app.test/x'),
					async () => new Response('x'.repeat(64))
				)
				.then((r) => r.text())
				.then(
					(t) => (got = `${t.length} at ${loop.now}`),
					(e: Error) => (got = `failed ${e.message} at ${loop.now}`)
				);
			await loop.run();
			return got;
		};
		for (let seed = 1; seed <= 30; seed++)
			expect(await fate(seed, ['/a', '/b', '/c']), `seed ${seed}`).toBe(await fate(seed, []));
	});

	it('answers every request on the loop, the same way for the same seed', async () => {
		const a = await run(11, ['delay', 'reorder', 'drop', 'cut']);
		const b = await run(11, ['delay', 'reorder', 'drop', 'cut']);
		expect(a).toEqual(b);
		expect(a.out).toHaveLength(6);
	});

	it('a render the server said it cut short is recorded on the exchange it answered, and only there', async () => {
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set(), rates: {} });
		const restore = install(
			globalThis,
			platform({
				name: 'server',
				loop,
				rng: rng(1),
				node: true,
				noted: (_, fact, detail) => note_answering(fact, detail)
			})
		);
		try {
			noted.say('render.cut', 'said while answering nothing');
			for (const path of ['/cut', '/whole'])
				void net
					.send('tab-1#1', new Request(`https://app.test${path}`), async () => {
						if (path === '/cut') {
							noted.say('render.other', 'not a cut');
							noted.say('render.cut', 'the request was cancelled');
							noted.say('render.cut', 'said later');
						}
						return new Response(path);
					})
					.then((r) => r.text());
			await loop.run();
		} finally {
			restore();
		}
		expect(net.exchanges.map((e) => [new URL(e.url).pathname, e.render_cut])).toEqual([
			['/cut', 'the request was cancelled'],
			['/whole', undefined]
		]);
	});

	it('with no faults, every answer arrives whole', async () => {
		const { out } = await run(5, []);
		expect(out.sort()).toEqual([0, 1, 2, 3, 4, 5].map((i) => `answer /r/${i}`));
	});

	it('a body that came whole, or was cut, is off the wire: its document is not busy (islands_wake judged nothing)', async () => {
		const loop = new Loop(rng(5));
		const net = new Network({ loop, rng: rng(5), faults: new Set(['cut']), rates: { cut: 0.5 } });
		for (let i = 0; i < 6; i++)
			void net
				.send(
					`tab-${i}#1`,
					new Request(`https://app.test/r/${i}`),
					async () => new Response('x'.repeat(64))
				)
				.then((r) => r.text())
				.catch(() => {});
		await loop.run();
		expect(net.busy()).toBe(false);
		for (let i = 0; i < 6; i++) expect(net.busy_for(`tab-${i}#1`), `tab-${i}`).toBe(false);
	});

	it('a body the server is still writing is on the wire while its next piece waits on the server (#2496)', async () => {
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		const encoder = new TextEncoder();
		const busy_between: boolean[] = [];
		void net
			.send(
				'tab-1#1',
				new Request('https://app.test/batch', { method: 'POST' }),
				async () =>
					new Response(
						new ReadableStream<Uint8Array>({
							start(controller) {
								controller.enqueue(encoder.encode('first'));
								loop.add('host', 'a region renders for 3 s', 3_000, () => {
									controller.enqueue(encoder.encode('last'));
									controller.close();
								});
							}
						})
					)
			)
			.then(async (r) => {
				const reader = r.body!.getReader();
				await reader.read();
				busy_between.push(net.busy());
				while (!(await reader.read()).done);
			});
		await loop.run();
		expect(busy_between).toEqual([true]);
		expect(net.busy()).toBe(false);
	});

	async function silent_after_first(url: string) {
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		let first_at = -1;
		void net
			.send(
				'tab-1#1',
				new Request(url, { method: 'POST' }),
				async () =>
					new Response(
						new ReadableStream<Uint8Array>({
							start(controller) {
								controller.enqueue(new TextEncoder().encode('first'));
							}
						})
					)
			)
			.then(async (r) => {
				await r.body!.getReader().read();
				first_at = loop.now;
			});
		await loop.run();
		return { loop, net, first_at: () => first_at };
	}

	it("a hole stream quiet past core's limit is no longer work in flight, so a page still waiting on it is judged stuck (#2521 review: planted silence, seed 1000054654)", async () => {
		const { loop, net, first_at } = await silent_after_first('https://app.test/__ogygia__/batch');
		expect(first_at()).toBeGreaterThanOrEqual(0);
		const limit = net.quiet_until();
		expect(limit).toBe(first_at() + STREAM_QUIET_MS);
		await loop.run(limit - loop.now - 1);
		expect(net.busy()).toBe(true);
		expect(net.busy_for('tab-1#1')).toBe(true);
		await loop.run(2);
		expect(net.busy()).toBe(false);
		expect(net.busy_for('tab-1#1')).toBe(false);
		expect(net.quiet_until()).toBe(Infinity);
	});

	it('a body core puts no limit on (a page, a file) stays work in flight however long its server is silent (#2521)', async () => {
		const { loop, net } = await silent_after_first('https://app.test/some/page');
		expect(net.quiet_until()).toBe(Infinity);
		await loop.run(3_600_000);
		expect(net.busy()).toBe(true);
	});

	it("a calm tab's request is never held long: its legs stay short under reorder", async () => {
		const loop = new Loop(rng(3));
		const net = new Network({
			loop,
			rng: rng(3),
			faults: new Set(['delay', 'reorder']),
			rates: { reorder: 1 }
		});
		net.calm('tab-9');
		let at = -1;
		void net
			.send('tab-9', new Request('https://app.test/'), async () => new Response('x'))
			.then((r) => r.text())
			.then(() => (at = loop.now));
		await loop.run();
		// (request leg, response leg, one chunk and the end, each at most 120 ms)
		expect(at).toBeGreaterThan(0);
		expect(at).toBeLessThanOrEqual(4 * 120);
	});

	it("a replica that is down answers 503 at its edge, its server never asked; a calm tab's hop, and any other host, never (a peer's failover: no run saw a 5xx)", async () => {
		const loop = new Loop(rng(7));
		const net = new Network({
			loop,
			rng: rng(7),
			faults: new Set(['down']),
			rates: { down: 1 },
			downable: (url) => url.origin === 'https://peer.test'
		});
		net.calm('tab-9');
		const asked: string[] = [];
		const status: Record<string, number> = {};
		// (a server's hop, made while it answers the tab's own request)
		const hop = (behalf: string, url: string) =>
			void net
				.send(`${behalf}#1`, new Request('https://app.test/p'), async () => {
					const r = await net.send('server', new Request(url), async () => {
						asked.push(`${behalf} ${url}`);
						return new Response('x');
					});
					status[`${behalf} ${url}`] = r.status;
					return new Response('page');
				})
				.then((r) => r.text());
		hop('tab-1', 'https://peer.test/og/fragment/page');
		hop('tab-1', 'https://peer2.test/og/fragment/page');
		hop('tab-9', 'https://peer.test/og/fragment/page');
		// (a page's own download from the peer, an island's chunk, is its CDN's: never down; gen 208,
		// seed 4: every such chunk a 503)
		let chunk = 0;
		void net
			.send(
				'tab-1#1',
				new Request('https://peer.test/_app/immutable/x.js'),
				async () => new Response('x')
			)
			.then((r) => (chunk = r.status));
		await loop.run();
		expect(chunk).toBe(200);
		expect(status).toEqual({
			'tab-1 https://peer.test/og/fragment/page': expect.any(Number),
			'tab-1 https://peer2.test/og/fragment/page': 200,
			'tab-9 https://peer.test/og/fragment/page': 200
		});
		expect(asked).not.toContain('tab-1 https://peer.test/og/fragment/page');
		// (a 500 or a 503, by the request's draw: the edges of `status >= 500` and `< 500` both seen)
		const seen = new Set<number>();
		for (let s = 0; s < 40; s++) {
			const l = new Loop(rng(s));
			const n = new Network({
				loop: l,
				rng: rng(s),
				faults: new Set(['down']),
				rates: { down: 1 },
				downable: () => true
			});
			void n
				.send('tab-1#1', new Request('https://app.test/p'), async () => {
					const r = await n.send(
						'server',
						new Request('https://peer.test/x'),
						async () => new Response('x')
					);
					seen.add(r.status);
					return new Response('page');
				})
				.then((r) => r.text());
			await l.run();
		}
		expect([...seen].sort((a, b) => a - b)).toEqual([500, 503]);
	});

	it('a stalled answer comes 10 to 40 s late, and the exchange says it stalled; a calm one never', async () => {
		// (a batch's stream gives up after 10 s with no answer, `batch-stream` -> stalled; legs top
		// out at 3 s, so no run saw it)
		const loop = new Loop(rng(4));
		const net = new Network({ loop, rng: rng(4), faults: new Set(['stall']), rates: { stall: 1 } });
		net.calm('tab-9');
		const at: Record<string, number> = {};
		for (const tab of ['tab-1', 'tab-9'])
			void net
				.send(`${tab}#1`, new Request('https://app.test/'), async () => new Response('x'))
				.then((r) => r.text())
				.then(() => (at[tab] = loop.now));
		await loop.run();
		expect(at['tab-1']).toBeGreaterThanOrEqual(10_000);
		expect(at['tab-1']).toBeLessThanOrEqual(40_010);
		expect(at['tab-9']).toBeLessThan(100);
		const by = Object.fromEntries(net.exchanges.map((e) => [e.from, e.stalled === true]));
		expect(by).toEqual({ 'tab-1#1': true, 'tab-9#1': false });
	});

	it('some stalls come midway: the head arrives on time and the body goes quiet 10 to 40 s', async () => {
		// (a batch stream that started reading and then went quiet, `batch-stream: reading -> stalled`:
		// a stall only ever held an answer's start)
		const loop = new Loop(rng(6));
		const net = new Network({ loop, rng: rng(6), faults: new Set(['stall']), rates: { stall: 1 } });
		const body = () =>
			new ReadableStream<Uint8Array>({
				start(c) {
					c.enqueue(new TextEncoder().encode('a'));
					c.enqueue(new TextEncoder().encode('b'));
					c.close();
				}
			});
		const seen: Array<{ head: number; whole: number }> = [];
		for (let i = 0; i < 12; i++)
			void net
				.send(`tab-1#1`, new Request(`https://app.test/r/${i}`), async () => new Response(body()))
				.then(async (r) => {
					const head = loop.now;
					expect(await r.text()).toBe('ab');
					seen.push({ head, whole: loop.now });
				});
		await loop.run();
		expect(seen).toHaveLength(12);
		const midway = seen.filter((s) => s.head < 10_000);
		const held = seen.filter((s) => s.head >= 10_000);
		expect(midway.length).toBeGreaterThan(0);
		expect(held.length).toBeGreaterThan(0);
		for (const s of midway) expect(s.whole - s.head).toBeGreaterThanOrEqual(10_000);
		for (const s of seen) expect(s.whole).toBeLessThanOrEqual(41_000);
		expect(net.exchanges.every((e) => e.stalled === true)).toBe(true);
	});

	it('a stalled body breaks off when its tab goes offline, not when its stall would have ended (#2231)', async () => {
		// (the break waited behind the stalled piece, 10 to 40 s: the tab was back online, off the
		// wire, its island's import still hanging, and the page judged asleep)
		const loop = new Loop(rng(6));
		const net = new Network({ loop, rng: rng(6), faults: new Set(['stall']), rates: { stall: 1 } });
		const body = () =>
			new ReadableStream<Uint8Array>({
				start(c) {
					c.enqueue(new TextEncoder().encode('a'));
					c.enqueue(new TextEncoder().encode('b'));
					c.close();
				}
			});
		const broke: number[] = [];
		const heads: number[] = [];
		for (let i = 0; i < 12; i++)
			void net
				.send('tab-1#1', new Request(`https://app.test/r/${i}`), async () => new Response(body()))
				.then(async (r) => {
					heads.push(loop.now);
					await r.text();
				})
				.catch(() => broke.push(loop.now));
		await loop.run(5_000);
		expect(heads.length, 'some heads came on time, their bodies quiet').toBeGreaterThan(0);
		const off = loop.now;
		net.offline('tab-1', true);
		await loop.run(100);
		expect(broke, 'every request, head come or not, failed as the tab went offline').toHaveLength(
			12
		);
		for (const at of broke) expect(at - off).toBeLessThanOrEqual(10);
		expect(net.busy_for('tab-1#1')).toBe(false);
		expect(net.exchanges.filter((e) => e.lost === true)).toHaveLength(heads.length);
	});

	it('a document the tab has left hears nothing more: no answer, head or body, and nothing in flight (gen 192, seed 11)', async () => {
		// (a browser calls off a document's fetches as it unloads it: a left document's stalled chunk
		// landed 31 s later, its code ran over a closed window, and its rejection read as the run's)
		const loop = new Loop(rng(6));
		const net = new Network({ loop, rng: rng(6), faults: new Set(['stall']), rates: { stall: 1 } });
		const body = () =>
			new ReadableStream<Uint8Array>({
				start(c) {
					c.enqueue(new TextEncoder().encode('a'));
					c.enqueue(new TextEncoder().encode('b'));
					c.close();
				}
			});
		const heard: string[] = [];
		for (let i = 0; i < 12; i++)
			void net
				.send('tab-1#1', new Request(`https://app.test/r/${i}`), async () => new Response(body()))
				.then(
					async (r) => {
						heard.push(`head ${i}`);
						await r.text().then(
							() => heard.push(`body ${i}`),
							() => heard.push(`body failed ${i}`)
						);
					},
					() => heard.push(`failed ${i}`)
				);
		// (the next document's request goes on as before)
		const next = net
			.send('tab-1#2', new Request('https://app.test/next'), async () => new Response(body()))
			.then((r) => r.text());
		await loop.run(5_000);
		const heads = heard.length;
		net.leave('tab-1#1');
		await loop.run();
		expect(await next).toBe('ab');
		// (some heads came on time, before it was left: their bodies were held midway, and never come)
		expect(heard).toHaveLength(heads);
		expect(heard.every((h) => h.startsWith('head '))).toBe(true);
		expect(net.unanswered()).toBe(0);
		const left = net.exchanges.filter((e) => e.from === 'tab-1#1');
		expect(left.filter((e) => e.status === 'aborted').length).toBe(12 - heads);
	});

	it("a calm tab's request comes from a client address of its own (gen 78, seed 78013)", async () => {
		// (the reference load met the rate limit the run's own hole retries had used up, got 429
		// for its holes and showed their fallbacks)
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		net.calm('tab-9');
		const seen: Record<string, string> = {};
		for (const tab of ['tab-1', 'tab-9'])
			void net.send(`${tab}#1`, new Request('https://app.test/'), async () => {
				seen[tab] = client_address();
				return new Response('x');
			});
		await loop.run();
		expect(seen['tab-1']).toBeDefined();
		expect(seen['tab-9']).toBeDefined();
		expect(seen['tab-9']).not.toBe(seen['tab-1']);
	});

	it('a request the client calls off before its answer came reads aborted, though the server answered (palaestra seed 99)', async () => {
		// (the server's answer, landing after the call-off, wrote its status over `aborted`: the waste
		// oracle counted a hole's called-off fetch as an ask)
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		const called_off = new AbortController();
		const heard = net
			.send(
				'tab-1#1',
				new Request('https://app.test/slow', { signal: called_off.signal }),
				() =>
					new Promise<Response>((answer) =>
						loop.add('server', 'renders', 300, () => answer(new Response('late')))
					)
			)
			.then(
				() => 'answered',
				(e: Error) => e.name
			);
		await loop.run(10);
		called_off.abort();
		await loop.run(1_000);
		expect(await heard).toBe('AbortError');
		expect(net.exchanges.map((e) => e.status)).toEqual(['aborted']);
	});

	it('a held request reaches its server only once let go, and one called off or lost meanwhile never does', async () => {
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		const asked: string[] = [];
		const handler = async (r: Request) => {
			asked.push(new URL(r.url).pathname);
			return new Response('x');
		};
		const let_go = net.hold((url) => url.pathname !== '/free');
		const called_off = new AbortController();
		const answered = net.send('tab-1#1', new Request('https://app.test/held'), handler);
		void net
			.send('tab-1#1', new Request('https://app.test/off', { signal: called_off.signal }), handler)
			.catch(() => {});
		void net.send('tab-2#1', new Request('https://app.test/lost'), handler).catch(() => {});
		void net.send('tab-1#1', new Request('https://app.test/free'), handler);
		await loop.run(10_000);
		expect(asked).toEqual(['/free']);
		expect(net.busy()).toBe(true);
		called_off.abort();
		net.offline('tab-2', true);
		await loop.run(100);
		const at = loop.now;
		let_go();
		let_go();
		await loop.run();
		expect(await answered).toBeInstanceOf(Response);
		expect(asked).toEqual(['/free', '/held']);
		expect(net.exchanges.find((e) => e.url.endsWith('/held'))!.status).toBe(200);
		expect(loop.now).toBeGreaterThan(at);
	});

	it('two holds by one test each keep their own requests, and the network ending fails what is still held, and leaves one lost meanwhile as it was', async () => {
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		const asked: string[] = [];
		const handler = async (r: Request) => {
			asked.push(new URL(r.url).pathname);
			return new Response('x');
		};
		const any = () => true;
		const first = net.hold(any);
		const one = net.send('tab-1#1', new Request('https://app.test/one'), handler);
		const second = net.hold(any);
		const two = net.send('tab-1#1', new Request('https://app.test/two'), handler);
		const third = net.hold(any);
		const three = net.send('tab-1#1', new Request('https://app.test/three'), handler).then(
			() => 'answered',
			(e: unknown) => (e instanceof Error ? e.message : String(e))
		);
		void net.send('tab-2#1', new Request('https://app.test/lost'), handler).catch(() => {});
		second();
		await loop.run(10_000);
		expect(asked, 'a request any hold names stays until every such hold lets go').toEqual([]);
		net.offline('tab-2', true);
		first();
		await loop.run(10_000);
		expect(asked).toEqual(['/one', '/two']);
		expect(await one).toBeInstanceOf(Response);
		expect(await two).toBeInstanceOf(Response);
		expect(net.held(), 'one lost meanwhile is held no more').toEqual(['https://app.test/three']);
		net.end();
		expect(await three).toMatch(/Failed to fetch/);
		expect(
			net.exchanges.find((e) => e.url.endsWith('/lost'))!.status,
			'the end leaves one lost meanwhile as it was lost'
		).toBe('offline');
		expect(net.busy()).toBe(false);
		third();
		await loop.run(10_000);
		expect(asked).toEqual(['/one', '/two']);
	});

	it('a hold that names a hole a batch carries keeps back only that hole’s part, and the end after it, until let go: the other parts come as the server writes them', async () => {
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		const part = (slot: string) => `<template data-ogygia-slot="${slot}">${slot}</template>`;
		const handler = async () =>
			new Response(
				new ReadableStream<Uint8Array>({
					start(c) {
						const e = new TextEncoder();
						for (const s of ['a', 'b', 'c', '__ogygia_done__']) c.enqueue(e.encode(part(s)));
						c.close();
					}
				})
			);
		const holes = [
			'/__ogygia__?id=x&props=1&sig=a',
			'/__ogygia__?id=x&props=2&sig=b',
			'/__ogygia__?id=x&props=3&sig=c'
		];
		const let_go = net.hold((url) => url.searchParams.get('props') === '2');
		const answer = net.send(
			'tab-1#1',
			new Request('https://app.test/__ogygia__', { method: 'POST', body: JSON.stringify(holes) }),
			handler
		);
		let text = '';
		let over = false;
		const read = async () => {
			const reader = (await answer).body!.getReader();
			for (;;) {
				const r = await reader.read();
				if (r.done) return void (over = true);
				text += new TextDecoder().decode(r.value);
			}
		};
		void read();
		await loop.run(10_000);
		expect(text, 'the parts it does not name come').toBe(part('a') + part('c'));
		expect(over, 'and the answer is not over').toBe(false);
		expect(net.held(), 'the batch is named as held').toEqual(['https://app.test/__ogygia__']);
		let_go();
		await loop.run(10_000);
		expect(text).toBe(part('a') + part('c') + part('b') + part('__ogygia_done__'));
		expect(over).toBe(true);
		expect(net.held()).toEqual([]);
	});

	it('each visitor comes from a client address of its own, and its server hops keep it', async () => {
		// (a crowd of visitors shared one address, so a per-client rate limit saw one client)
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		net.address('tab-2', '10.0.1.2');
		const seen: Record<string, string> = {};
		const peer = async () => {
			seen.hop = client_address();
			return new Response('peer');
		};
		for (const tab of ['tab-1', 'tab-2'])
			void net.send(`${tab}#1`, new Request('https://app.test/'), async () => {
				seen[tab] = client_address();
				if (tab === 'tab-2') await net.send('server-0', new Request('https://peer.test/f'), peer);
				return new Response('x');
			});
		await loop.run();
		expect(seen).toEqual({ 'tab-1': '10.0.0.1', 'tab-2': '10.0.1.2', hop: '10.0.1.2' });
	});

	it("a server's hop names the document whose request it was answering", async () => {
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		const peer = async () => new Response('peer');
		void net.send('tab-1#2', new Request('https://app.test/p'), async () => {
			const hop = await net.send('server-0', new Request('https://peer.test/f'), peer);
			return new Response(await hop.text());
		});
		await loop.run();
		expect(net.exchanges.map((e) => [e.from, e.for])).toEqual([
			['tab-1#2', undefined],
			['server-0', 'tab-1#2']
		]);
	});

	it("a server hears its request called off when the connection closes, as a Node server's request signal does", async () => {
		// (Kit's live-query stream wrote to a body the client had cancelled and, its request never
		// called off, reported it to handleError as a 500; gen 8, seed 24)
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		const heard: Record<string, boolean> = {};
		const live = (name: string) => async (r: Request) => {
			r.signal.addEventListener('abort', () => (heard[name] = true));
			heard[name] = false;
			// (a body that never ends: a live answer)
			return new Response(new ReadableStream({ pull: () => new Promise(() => {}) }));
		};
		const called_off = new AbortController();
		const cancelled = net.send('tab-1#1', new Request('https://app.test/cancel'), live('cancel'));
		void net.send(
			'tab-1#1',
			new Request('https://app.test/abort', { signal: called_off.signal }),
			live('abort')
		);
		void net.send('tab-1#2', new Request('https://app.test/left'), live('left'));
		void net.send('tab-1#3', new Request('https://app.test/whole'), async (r) => {
			r.signal.addEventListener('abort', () => (heard.whole = true));
			heard.whole = false;
			return new Response('x');
		});
		await loop.run(1_000);
		void (await cancelled).body?.cancel();
		called_off.abort();
		net.leave('tab-1#2');
		await loop.run(2_000);
		expect(heard).toEqual({ cancel: true, abort: true, left: true, whole: false });
	});

	it('offline fails at once', async () => {
		const loop = new Loop(rng(1));
		const net = new Network({ loop, rng: rng(1), faults: new Set() });
		net.offline('tab-1', true);
		const p = net.send('tab-1', new Request('https://app.test/'), async () => new Response('x'));
		const settled = p.then(
			() => 'ok',
			(e: Error) => e.message
		);
		await loop.run();
		expect(await settled).toContain('offline');
	});
});
