// The server loads the HTML sink (transport.ts vouches a remote answer with it). Loading it must not
// start the page's download record: in Node that is a resource-timing observer held for the life of
// the process, fed every fetch the server makes, and work a bench's window counts (#2525 started it at
// the sink's top level).
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllGlobals();
});

it.each([
	['the server transport', () => import('../src/transport.ts')],
	['the server hooks', () => import('../src/hooks.ts')],
	['the internal server entry', () => import('../src/internal-server.ts')]
])('loading %s starts no resource-timing observer', async (_name, load) => {
	let made = 0;
	vi.stubGlobal(
		'PerformanceObserver',
		class {
			constructor() {
				made++;
			}
			observe(): void {}
			disconnect(): void {}
		}
	);
	vi.resetModules();
	await load();
	expect(made).toBe(0);
});
