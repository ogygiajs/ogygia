// A model checker loads a module and re-runs it from a fixed seed: a module that wires a host API
// (a performance observer, a document listener) while it loads cannot be loaded that way
// (anumana v8). The runtime's client modules wire theirs when the boot starts or a loader is first
// called, never as they load.
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

/** A document-like host that records what the modules under test wire onto it. */
function spy_on_host() {
	const observers: string[] = [];
	const listeners: string[] = [];
	class Observer {
		constructor(_heard: unknown) {
			observers.push('new');
		}
		observe(init: unknown): void {
			observers.push(`observe ${JSON.stringify(init)}`);
		}
		disconnect(): void {}
	}
	vi.stubGlobal('PerformanceObserver', Observer);
	vi.stubGlobal('document', { visibilityState: 'visible' });
	const add = (type: string, _listener: unknown, options: unknown) =>
		listeners.push(`${type} ${JSON.stringify(options)}`);
	vi.stubGlobal('addEventListener', add);
	vi.stubGlobal('window', { addEventListener: add, removeEventListener() {} });
	vi.resetModules();
	return { observers, listeners };
}

describe('importing the runtime wires no host API', () => {
	it('the load scheduler adds no listener and starts no performance observer when it is imported', async () => {
		const host = spy_on_host();
		await import('../src/runtime/load-scheduler.ts');
		expect(host.listeners).toEqual([]);
		expect(host.observers).toEqual([]);
	});

	it('the loader record starts no performance observer when it is imported or a loader is made', async () => {
		const host = spy_on_host();
		const { import_again } = await import('../src/runtime/import-again.ts');
		import_again(() => Promise.resolve(1));
		expect(host.observers).toEqual([]);
	});
});

describe('the boot starts the load scheduler, once', () => {
	it('starting it hears the first click and key, and the downloads from the timeline on, each once', async () => {
		const host = spy_on_host();
		const { start_load_scheduler } = await import('../src/runtime/load-scheduler.ts');
		start_load_scheduler();
		start_load_scheduler();
		const options = JSON.stringify({ capture: true, passive: true, once: true });
		expect(host.listeners).toEqual([`pointerdown ${options}`, `keydown ${options}`]);
		expect(host.observers).toEqual(['new', 'observe {"type":"resource","buffered":true}']);
	});

	it('the first call of a loader starts the record, and a second loader adds no second observer', async () => {
		const host = spy_on_host();
		const { import_again } = await import('../src/runtime/import-again.ts');
		const first = import_again(() => Promise.resolve(1));
		const second = import_again(() => Promise.resolve(2));
		expect(host.observers).toEqual([]);
		await first();
		await second();
		expect(host.observers).toEqual(['new', 'observe {"type":"resource","buffered":true}']);
	});
});
