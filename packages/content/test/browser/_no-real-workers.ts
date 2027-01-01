/**
 * A browser test setup file: no test starts a real `Worker` or `SharedWorker`.
 *
 * WebKit on Linux (CI's engine) breaks its network process when a module worker is terminated while
 * it still loads its modules, and a dev server's worker loads hundreds. The page loses its
 * connection to the runner ("Browser connection was closed") or every later request hangs, and the
 * run dies in whichever test file comes next (#2821). The search palette starts a worker and lets
 * it go on unmount, so a test that mounts it with the real client did this at random. A test that
 * needs a worker stubs `Worker` with a stand-in (`vi.stubGlobal`, as
 * search-palette-recovery.test.ts does), or mocks the search client (search-palette.test.ts); a
 * test that starts a real one fails here, in every engine. A worker started outside a test
 * (`beforeAll`, module scope) is blamed on the next test that ends.
 */
import { afterEach } from 'vitest';

const started: string[] = [];

function refused(kind: string): new (url: string | URL) => never {
	return class RealWorkerRefused {
		constructor(url: string | URL) {
			started.push(String(url));
			throw new Error(`a browser test started a real ${kind} (${url}): stub it (#2821)`);
		}
	} as unknown as new (url: string | URL) => never;
}

globalThis.Worker = refused('Worker') as unknown as typeof Worker;
if ('SharedWorker' in globalThis)
	globalThis.SharedWorker = refused('SharedWorker') as unknown as typeof SharedWorker;

afterEach(() => {
	const urls = started.splice(0);
	if (urls.length > 0) {
		throw new Error(
			`this test started ${urls.length} real Worker(s) (${urls.join(', ')}): stub Worker or mock the search client (#2821)`
		);
	}
});
