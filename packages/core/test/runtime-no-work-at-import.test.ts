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
	vi.stubGlobal('addEventListener', (type: string) => listeners.push(type));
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
