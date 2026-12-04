// import-again.ts: a WebKit-timed retry's status is asked of the server by code loaded on use
// (runtime/status-told.ts). When that code itself does not load, the status tells nothing, and the
// retry falls back to the download rule: asked for again, never stuck (#2325).
import { expect, it, vi } from 'vitest';
import { observe } from '@ogygia/machine';

vi.mock('../src/runtime/status-told.ts', () => {
	throw new TypeError('Failed to fetch dynamically imported module: https://shop.test/status.js');
});

const { import_again, on_reload_needed } = await import('../src/runtime/import-again.ts');

const SAFARI = new TypeError('Importing a module script failed.');

it('a status read whose own code did not load tells nothing: the loader asks again, never stuck, and asks the server nothing (#2325)', async () => {
	const said: string[] = [];
	on_reload_needed((url) => said.push(url));
	const entries = vi
		.spyOn(performance, 'getEntriesByName')
		.mockImplementation(
			(name) =>
				(name.includes('og-retry') ? [{ responseStart: 1 }] : []) as unknown as PerformanceEntryList
		);
	const fetched = vi
		.spyOn(globalThis, 'fetch')
		.mockImplementation(async () => new Response('', { status: 200 }));
	const moves: string[] = [];
	const off = observe((name, from, to) => {
		if (name === 'import-again') moves.push(`${from.kind} -> ${to ? to.kind : 'stopped'}`);
	});
	try {
		const file = 'https://shop.test/_app/immutable/chunks/status-lost.js';
		const asked: string[] = [];
		const load = import_again(
			() => Promise.reject(SAFARI),
			async (url: string) => {
				asked.push(url);
				throw SAFARI;
			},
			file
		);
		await expect(load()).rejects.toBe(SAFARI);
		await expect(load()).rejects.toBe(SAFARI);
		await expect(load()).rejects.toBe(SAFARI);
		expect(moves, 'never stuck').not.toContain('failed -> stuck');
		expect(said, 'no reload asked for').toEqual([]);
		expect(fetched, 'no status asked').not.toHaveBeenCalled();
		expect(asked).toEqual([`${file}?og-retry=1`, `${file}?og-retry=2`]);
	} finally {
		off();
		entries.mockRestore();
		fetched.mockRestore();
		on_reload_needed(() => {});
	}
});
