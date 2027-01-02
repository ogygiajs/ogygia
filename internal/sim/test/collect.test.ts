// A seeded collection schedule: an opt-in fault class that lets the host collect between turns,
// so a weak reference can empty and a finalization callback can run on a loop step the seed chose.
import { existsSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { Loop } from '../src/loop.ts';
import { Collector, install, platform } from '../src/platform.ts';
import { rng } from '../src/rng.ts';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const host_collect = async (): Promise<void> => {
	for (let i = 0; i < 3; i++) {
		await new Promise<void>((r) => setImmediate(r));
		gc();
	}
};

const realm_with = (
	name: string,
	loop: Loop,
	collector: Collector | null
): {
	realm: Record<string, unknown>;
	restore: () => void;
	WeakRef: WeakRefConstructor;
	FinalizationRegistry: FinalizationRegistryConstructor;
} => {
	const realm: Record<string, unknown> = {};
	const restore = install(realm, platform({ name, loop, rng: rng(1) }), collector);
	return {
		realm,
		restore,
		WeakRef: realm.WeakRef as WeakRefConstructor,
		FinalizationRegistry: realm.FinalizationRegistry as FinalizationRegistryConstructor
	};
};

const OUTPUT = fileURLToPath(
	new URL('../../../apps/palaestra/.svelte-kit/output', import.meta.url)
);
const built = existsSync(`${OUTPUT}/server/index.js`);

describe('the loop between turns', () => {
	it('runs between after settle and before the next task, and is a no-op when absent', async () => {
		const events: string[] = [];
		let loop!: Loop;
		loop = new Loop(rng(1), {
			between: async () => {
				events.push(`between ${loop.now}`);
			}
		});
		loop.add('server', 'tick', 5, () => events.push(`task ${loop.now}`));
		await loop.run();
		expect(events).toEqual(['between 0', 'task 5']);

		const plain = new Loop(rng(1));
		plain.add('server', 'tick', 5, () => events.push(`plain ${plain.now}`));
		await plain.run();
		expect(events).toEqual(['between 0', 'task 5', 'plain 5']);
	});
});

describe('a seeded collection schedule', () => {
	it('forgets an unreachable world() watcher at a step, its finalizer runs as a loop task on its realm, and bump() stops hearing it', async () => {
		const collector = new Collector();
		let loop!: Loop;
		loop = new Loop(rng(11), {
			between: async () => {
				await collector.sweep(loop);
			}
		});
		const p = platform({ name: 'server', loop, rng: rng(11), node: true });
		const restore = install(globalThis, p, collector);
		try {
			vi.resetModules();
			const { world, watch_world } = await import('../../../packages/machine/src/world.ts');
			const w = world();
			const heard: string[] = [];
			const arm = (): void => {
				const owner = {};
				watch_world(w, owner, () => heard.push('owner'));
			};
			arm();
			expect((w as unknown as { _watchers: Set<unknown> })._watchers.size).toBe(1);
			w.bump();
			expect(heard).toEqual(['owner']);
			loop.add('server', 'tick', 10, () => {});
			await loop.step();
			expect(loop.log.some((l) => l.startsWith('0 # collect '))).toBe(true);
			expect(loop.log.some((l) => l === '0 server finalizer')).toBe(true);
			expect((w as unknown as { _watchers: Set<unknown> })._watchers.size).toBe(0);
			w.bump();
			expect(heard).toEqual(['owner']);
		} finally {
			restore();
			vi.resetModules();
		}
	});

	it('keeps a reachable world() watcher, still hearing bump() after the collection step', async () => {
		const collector = new Collector();
		let loop!: Loop;
		loop = new Loop(rng(12), {
			between: async () => {
				await collector.sweep(loop);
			}
		});
		const p = platform({ name: 'server', loop, rng: rng(12), node: true });
		const restore = install(globalThis, p, collector);
		try {
			vi.resetModules();
			const { world, watch_world } = await import('../../../packages/machine/src/world.ts');
			const w = world();
			const heard: string[] = [];
			const owner = {};
			watch_world(w, owner, () => heard.push('owner'));
			expect(owner).toBeDefined();
			loop.add('server', 'tick', 10, () => {});
			await loop.step();
			expect((w as unknown as { _watchers: Set<unknown> })._watchers.size).toBe(1);
			w.bump();
			expect(heard).toEqual(['owner']);
		} finally {
			restore();
			vi.resetModules();
		}
	});

	it('empties a dead WeakRef for good, re-arms a live one, and frees a target whose WeakRef is dropped (no leak)', async () => {
		const loop = new Loop(rng(2));
		const collector = new Collector();
		const { WeakRef: SimWeakRef, restore } = realm_with('tab-1#1', loop, collector);
		const unheld = (): { ref: WeakRef<object>; host: WeakRef<object> } => {
			const target = { payload: Array.from({ length: 1000 }, () => 1) };
			return { ref: new SimWeakRef(target), host: new WeakRef(target) };
		};
		try {
			const dead = unheld();
			const kept = { payload: Array.from({ length: 1000 }, () => 1) };
			const live = { ref: new SimWeakRef(kept), host: new WeakRef(kept) };
			await collector.sweep(loop);
			expect(dead.ref.deref()).toBeUndefined();
			expect(dead.host.deref()).toBeUndefined();
			expect(live.ref.deref()).toBe(kept);
			expect(live.host.deref()).toBe(kept);
			await collector.sweep(loop);
			expect(dead.ref.deref()).toBeUndefined();
			expect(live.ref.deref()).toBe(kept);

			const dropped = (() => {
				const target = { payload: Array.from({ length: 1000 }, () => 1) };
				const _held = new SimWeakRef(target);
				return new WeakRef(target);
			})();
			await host_collect();
			expect(dropped.deref()).toBeUndefined();
		} finally {
			restore();
		}
	});

	it('skips an unregistered finalizer before it runs, and one whose realm was dropped', async () => {
		const loop = new Loop(rng(3));
		const collector = new Collector();
		const a = realm_with('tab-1#1', loop, collector);
		const b = realm_with('tab-2#1', loop, collector);
		const c = realm_with('tab-3#1', loop, collector);
		const register = (
			registry: { register(target: object, held: unknown, token?: object): void },
			held: unknown,
			token?: object
		): void => {
			const target = {};
			registry.register(target, held, token);
		};
		try {
			const calls: string[] = [];
			const token = {};
			const canceled = new c.FinalizationRegistry(() => calls.push('canceled'));
			register(canceled, 'held', token);
			await collector.sweep(loop);
			expect(canceled.unregister(token)).toBe(true);
			while (await loop.step()) {}
			expect(calls).toEqual([]);

			const early = new a.FinalizationRegistry(() => calls.push('early'));
			const early_token = {};
			register(early, 'held', early_token);
			expect(early.unregister(early_token)).toBe(true);

			const dropped = new a.FinalizationRegistry(() => calls.push('dropped'));
			register(dropped, 'held');
			const kept = new b.FinalizationRegistry((held) => calls.push(String(held)));
			register(kept, 'kept');
			loop.drop('tab-1#1');
			await collector.sweep(loop);
			while (await loop.step()) {}
			expect(calls).toEqual(['kept']);
			expect(loop.log.some((l) => l.endsWith(' tab-2#1 finalizer'))).toBe(true);
			expect(loop.log.some((l) => l.endsWith(' tab-1#1 finalizer'))).toBe(false);
		} finally {
			a.restore();
			b.restore();
			c.restore();
		}
	});

	it('collects a target registered with itself as its unregister token', async () => {
		const loop = new Loop(rng(8));
		const collector = new Collector();
		const { FinalizationRegistry: SimRegistry, restore } = realm_with('tab-1#1', loop, collector);
		try {
			const calls: string[] = [];
			const registry = new SimRegistry((held) => calls.push(String(held)));
			const self = (() => {
				const target = {};
				registry.register(target, 'self', target);
				return new WeakRef(target);
			})();
			await collector.sweep(loop);
			expect(self.deref()).toBeUndefined();
			while (await loop.step()) {}
			expect(calls).toEqual(['self']);
		} finally {
			restore();
		}
	});

	it('a single realm install undo drops only that realm, not sibling realms on the same collector', async () => {
		const loop = new Loop(rng(9));
		const collector = new Collector();
		const a = realm_with('tab-1#1', loop, collector);
		const b = realm_with('tab-2#1', loop, collector);
		const calls: string[] = [];
		const registry_a = new a.FinalizationRegistry((held) => calls.push(String(held)));
		const registry_b = new b.FinalizationRegistry((held) => calls.push(String(held)));
		const register = (
			registry: { register(target: object, held: unknown): void },
			held: string
		): void => {
			const target = {};
			registry.register(target, held);
		};
		const kept = {};
		const ref_b = new b.WeakRef(kept);
		register(registry_a, 'a');
		register(registry_b, 'b');
		a.restore();
		await collector.sweep(loop);
		expect(ref_b.deref()).toBe(kept);
		while (await loop.step()) {}
		expect(calls).toEqual(['b']);
		b.restore();
		collector.release();
	});

	it('is off by default: WeakRef stays strong and FinalizationRegistry never calls back', async () => {
		const loop = new Loop(rng(4));
		const {
			WeakRef: SimWeakRef,
			FinalizationRegistry: SimRegistry,
			restore
		} = realm_with('tab-1#1', loop, null);
		let restored = false;
		try {
			const calls: unknown[] = [];
			const registry = new SimRegistry((held) => calls.push(held));
			const made = (() => {
				const target = { payload: Array.from({ length: 1000 }, () => 1) };
				registry.register(target, 'held');
				return { ref: new SimWeakRef(target), host: new WeakRef(target) };
			})();
			await host_collect();
			expect(made.ref.deref()).toBeDefined();
			expect(made.host.deref()).toBeDefined();
			expect(calls).toEqual([]);
			restore();
			restored = true;
			await host_collect();
			expect(made.ref.deref()).toBeUndefined();
			expect(made.host.deref()).toBeUndefined();
		} finally {
			if (!restored) restore();
		}
	});

	it('release() drops every strong hold and every registry entry, as World.end() does', async () => {
		const loop = new Loop(rng(5));
		const collector = new Collector();
		const {
			WeakRef: SimWeakRef,
			FinalizationRegistry: SimRegistry,
			restore
		} = realm_with('tab-1#1', loop, collector);
		const calls: unknown[] = [];
		const registry = new SimRegistry((held) => calls.push(held));
		const made = (() => {
			const a = { payload: Array.from({ length: 1000 }, () => 1) };
			const b = { payload: Array.from({ length: 1000 }, () => 1) };
			registry.register(b, 'held');
			return {
				ref: new SimWeakRef(a),
				host_ref: new WeakRef(a),
				host_entry: new WeakRef(b)
			};
		})();
		collector.release();
		restore();
		await host_collect();
		expect(made.ref.deref()).toBeUndefined();
		expect(made.host_ref.deref()).toBeUndefined();
		expect(made.host_entry.deref()).toBeUndefined();
		expect(calls).toEqual([]);
	});

	it('kills an omitted forget.register and a non-null WeakRef assumption under collect, while both pass with collection off', async () => {
		const omitted = async (collect: boolean, register: boolean): Promise<number> => {
			const loop = new Loop(rng(6));
			const collector = collect ? new Collector() : null;
			const {
				WeakRef: SimWeakRef,
				FinalizationRegistry: SimRegistry,
				restore
			} = realm_with('tab-1#1', loop, collector);
			const watchers = new Set<object>();
			const forget = new SimRegistry((watcher) => watchers.delete(watcher as object));
			const arm = (): void => {
				const owner = {};
				const watcher = { owner: new SimWeakRef(owner) };
				watchers.add(watcher);
				if (register) forget.register(owner, watcher, {});
			};
			arm();
			if (collector !== null) await collector.sweep(loop);
			while (await loop.step()) {}
			const left = watchers.size;
			restore();
			return left;
		};
		// Off, a registration and an omission look alike: nothing is ever collected.
		expect(await omitted(false, true)).toBe(1);
		expect(await omitted(false, false)).toBe(1);
		// On, a properly registered watcher is forgotten and the mutant without register survives.
		expect(await omitted(true, true)).toBe(0);
		expect(await omitted(true, false)).toBe(1);

		const assumed = async (
			collect: boolean
		): Promise<{ threw: boolean; name: string | undefined }> => {
			const loop = new Loop(rng(7));
			const collector = collect ? new Collector() : null;
			const { WeakRef: SimWeakRef, restore } = realm_with('tab-1#1', loop, collector);
			const ref = ((): WeakRef<object> => {
				const target = { name: 'target' };
				return new SimWeakRef(target);
			})();
			if (collector !== null) await collector.sweep(loop);
			let threw = false;
			let name: string | undefined;
			try {
				name = (ref.deref() as { name: string }).name;
			} catch {
				threw = true;
			}
			restore();
			return { threw, name };
		};
		expect(await assumed(false)).toEqual({ threw: false, name: 'target' });
		expect(await assumed(true)).toEqual({ threw: true, name: undefined });
	});
});

describe.skipIf(!built)('replay with a collection schedule', () => {
	for (const seed of [1, 3, 11]) {
		it(`seed ${seed} runs the same twice with --collect`, async () => {
			const argv = process.argv;
			vi.resetModules();
			process.argv = [...argv, '--collect'];
			try {
				const { run, trace_difference } = await import('../src/cli.ts');
				const a = await run(seed, 8);
				const b = await run(seed, 8);
				expect(trace_difference(a.log, b.log)).toBe('');
			} finally {
				process.argv = argv;
				vi.resetModules();
			}
		}, 300_000);
	}
});
