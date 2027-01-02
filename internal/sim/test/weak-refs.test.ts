// A run's weak references hold on for the run (collection is real time), and let go once it is over.
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { Browsers } from '../src/browser.ts';
import { completion_on_the_loop, history_by_document, navigation_starts } from '../src/happy.ts';
import { Loop } from '../src/loop.ts';
import { Network } from '../src/network.ts';
import { install, platform } from '../src/platform.ts';
import { rng } from '../src/rng.ts';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

const collect = async (): Promise<void> => {
	for (let i = 0; i < 3; i++) {
		await new Promise<void>((r) => setImmediate(r));
		gc();
	}
};

describe('a weak reference made in a run', () => {
	it('holds its target while the run lasts, and lets go once the run is over, even when a real finalization registry made before the run holds the reference (run 43495274517: a server Request’s abort reference in the host’s own registry kept every world alive, and the workers ran out of memory)', async () => {
		const loop = new Loop(rng(1));
		const realm: Record<string, unknown> = {};
		const restore = install(realm, platform({ name: 'server', loop, rng: rng(1) }));
		const SimWeakRef = realm.WeakRef as WeakRefConstructor;
		const registry = new FinalizationRegistry<unknown>(() => {});
		const watch = await (async () => {
			const target = { payload: Array.from({ length: 1000 }, () => 1) };
			const ref = new SimWeakRef(target);
			registry.register(target, { ref });
			return { ref, real: new WeakRef(target) };
		})();

		await collect();
		expect(watch.ref.deref()).toBeDefined();

		restore();
		await collect();
		expect(watch.real.deref()).toBeUndefined();
		expect(watch.ref.deref()).toBeUndefined();
	});

	it('holds its target no longer than it is itself held, as a strong reference would (a DOM library’s computed-style cache keeps one per element per layout and drops it when the element changes: all of them held to the run’s end ran a worker out of memory on a page of 10,000 elements, seed 274517047)', async () => {
		const loop = new Loop(rng(1));
		const realm: Record<string, unknown> = {};
		const restore = install(realm, platform({ name: 'tab-1', loop, rng: rng(1) }));
		const SimWeakRef = realm.WeakRef as WeakRefConstructor;
		const real = await (async () => {
			const target = { payload: Array.from({ length: 1000 }, () => 1) };
			const _held = new SimWeakRef(target);
			return new WeakRef(target);
		})();

		await collect();
		expect(real.deref()).toBeUndefined();
		restore();
	});
});

describe("a realm's platform", () => {
	it('lets go of its world once it ends, though code the world left behind still holds its timers and its clock (a server’s modules stay loaded in the process: each run kept its whole world, and the workers ran out of memory)', async () => {
		const kept = (() => {
			const loop = new Loop(rng(1));
			const p = platform({ name: 'server', loop, rng: rng(1), node: true });
			// oxlint-disable-next-line typescript/unbound-method -- the test keeps the method itself, as code the world left behind would
			const left = { timer: p.setTimeout(() => {}, 10), Date: p.Date, now: p.performance!.now };
			p.end();
			return { left, loop: new WeakRef(loop) };
		})();

		await collect();
		expect(kept.loop.deref()).toBeUndefined();
		expect(kept.left.Date.now()).toBe(kept.left.Date.now());
	});
});

describe('a document a tab has left', () => {
	it('lets go of its window while its machine moves can still be read (the moves reader kept every left document’s window, its DOM and its styles, and 40 actions ran a worker out of heap: #3162)', async () => {
		history_by_document();
		navigation_starts();
		const loop = new Loop(rng(1));
		completion_on_the_loop(loop);
		const r = rng(1);
		const network = new Network({ loop, rng: r, faults: new Set() });
		const browsers = new Browsers({
			loop,
			rng: r,
			network,
			origin: 'https://app.test',
			route: async () =>
				new Response('<!doctype html><html><head></head><body><p>hi</p></body></html>', {
					headers: { 'content-type': 'text/html; charset=utf-8' }
				})
		});
		try {
			const tab = browsers.open(browsers.visitor('v'));
			const nav = async (path: string): Promise<void> => {
				let done = false;
				void browsers.navigate(tab, 'goto', path).then(() => {
					done = true;
				});
				await loop.settle();
				for (let n = 0; !done && n < 1000; n++) if (!(await loop.step())) break;
				await loop.settle();
			};
			await nav('/a');
			const first = tab.realm;
			const ref = (() => {
				const old = tab.page.mainFrame.window as unknown as { __ogygia_moves?: () => string };
				old.__ogygia_moves = () => 'moves-a';
				return new WeakRef(old);
			})();
			await nav('/b');
			expect(tab.realm).not.toBe(first);
			await collect();
			expect(ref.deref() === undefined, 'the left document’s window is let go').toBe(true);
			expect(tab.moves_by.get(first)?.()).toBe('moves-a');
		} finally {
			completion_on_the_loop(null);
			await browsers.end();
		}
	});
});
