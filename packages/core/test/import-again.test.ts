// import-again.ts: a chunk whose download failed is asked for again under a fresh URL (the browser
// keeps the failed URL for the life of the page). The real browser behaviour is proven by the e2e
// lazy-chunk-retry spec; this pins the URL reading and the attempt sequence.
import { describe, expect, it, vi } from 'vitest';
import { flights, observe } from '@ogygia/machine';
import {
	downloaded,
	failed_download,
	import_again,
	import_dropped,
	is_failed_import,
	on_reload_needed,
	retry_url
} from '../src/runtime/import-again.ts';
import { download } from '../src/policies.ts';

const CHROMIUM = new TypeError(
	'Failed to fetch dynamically imported module: https://shop.test/_app/immutable/chunks/DmQpvhkC.js'
);
const FIREFOX = new TypeError(
	'error loading dynamically imported module: https://shop.test/_app/immutable/chunks/DmQpvhkC.js'
);
const SAFARI = new TypeError('Importing a module script failed.');

describe('is_failed_import', () => {
	it('tells a failed load from a module that threw, in every engine’s wording (#383)', () => {
		expect(is_failed_import(CHROMIUM)).toBe(true);
		expect(is_failed_import(FIREFOX)).toBe(true);
		expect(is_failed_import(SAFARI)).toBe(true);
		expect(is_failed_import(new TypeError('undefined is not a function'))).toBe(false);
		expect(is_failed_import(new ReferenceError('x is not defined'))).toBe(false);
		expect(is_failed_import(undefined)).toBe(false);
	});
});

describe('failed_download', () => {
	it('finds the failed download a wrapped failure carries as its cause (#2280)', () => {
		const missing = Object.assign(new Error('transportable_class_missing'), { cause: CHROMIUM });
		expect(failed_download(CHROMIUM)).toBe(CHROMIUM);
		expect(failed_download(missing)).toBe(CHROMIUM);
		expect(failed_download(new Error('outer', { cause: missing }))).toBe(CHROMIUM);
	});

	it('is null for a failure no download is behind, and for a cause chain that loops', () => {
		expect(failed_download(new Error('transportable_class_missing'))).toBeNull();
		expect(failed_download(new Error('threw', { cause: new TypeError('x') }))).toBeNull();
		expect(failed_download(undefined)).toBeNull();
		const loop = new Error('a') as Error & { cause?: unknown };
		loop.cause = new Error('b', { cause: loop });
		expect(failed_download(loop)).toBeNull();
	});
});

describe('downloaded', () => {
	it('a file the browser never reported is not downloaded', () => {
		expect(downloaded('https://shop.test/_app/immutable/chunks/never.js')).toBe(false);
	});
});

describe('retry_url', () => {
	it('adds the retry mark, keeping the rest of the URL', () => {
		expect(retry_url('https://shop.test/a.js', 1)).toBe('https://shop.test/a.js?og-retry=1');
		expect(retry_url('https://shop.test/a.js?v=3', 2)).toBe(
			'https://shop.test/a.js?v=3&og-retry=2'
		);
		expect(retry_url('https://shop.test/a.js?og-retry=1', 2)).toBe(
			'https://shop.test/a.js?og-retry=2'
		);
	});
});

describe('import_again', () => {
	it('loads normally while nothing failed', async () => {
		const fresh = vi.fn();
		const load = import_again(async () => 'core', fresh);
		await expect(load()).resolves.toBe('core');
		await expect(load()).resolves.toBe('core');
		expect(fresh).not.toHaveBeenCalled();
	});

	it('after a failed download, asks for its file under a new URL each time', async () => {
		const asked: string[] = [];
		const fresh = vi.fn(async (url: string) => {
			asked.push(url);
			if (asked.length === 1)
				throw new TypeError(`Failed to fetch dynamically imported module: ${url}`);
			return 'core';
		});
		const load = import_again(
			() => Promise.reject(CHROMIUM),
			fresh,
			'https://shop.test/_app/immutable/chunks/DmQpvhkC.js'
		);
		await expect(load()).rejects.toBe(CHROMIUM);
		await expect(load()).rejects.toThrow('og-retry=1');
		await expect(load()).resolves.toBe('core');
		expect(asked).toEqual([
			'https://shop.test/_app/immutable/chunks/DmQpvhkC.js?og-retry=1',
			'https://shop.test/_app/immutable/chunks/DmQpvhkC.js?og-retry=2'
		]);
	});

	it('a retry whose own download got no response reads as dropped; a first failure and a thrown module do not (#2271)', async () => {
		const retried = new TypeError('Failed to fetch dynamically imported module: x?og-retry=1');
		const load = import_again(
			() => Promise.reject(CHROMIUM),
			() => Promise.reject(retried),
			'https://shop.test/_app/immutable/chunks/Dropped1.js'
		);
		await expect(load()).rejects.toBe(CHROMIUM);
		await expect(load()).rejects.toBe(retried);
		await expect(import_dropped(retried)).resolves.toBe(true);
		await expect(import_dropped(CHROMIUM)).resolves.toBe(false);
		await expect(import_dropped(new TypeError('undefined is not a function'))).resolves.toBe(false);
	});

	it('when the failure names no URL (Safari), tries the plain load again', async () => {
		const fresh = vi.fn();
		const plain = vi
			.fn<() => Promise<string>>()
			.mockRejectedValueOnce(SAFARI)
			.mockResolvedValue('core');
		const load = import_again(plain, fresh);
		await expect(load()).rejects.toBe(SAFARI);
		await expect(load()).resolves.toBe('core');
		expect(fresh).not.toHaveBeenCalled();
	});

	it('when the failure names no URL (Safari) but the caller knows the file, asks for it under a new URL (#383)', async () => {
		vi.stubGlobal('location', new URL('https://shop.test/cart'));
		const file = 'https://shop.test/_app/immutable/entry/island.js';
		const asked: string[] = [];
		const fresh = vi.fn(async (url: string) => {
			asked.push(url);
			return 'island';
		});
		const load = import_again(() => Promise.reject(SAFARI), fresh, file);
		await expect(load()).rejects.toBe(SAFARI);
		await expect(load()).resolves.toBe('island');
		expect(asked).toEqual([`${file}?og-retry=1`]);
		vi.unstubAllGlobals();
	});

	it('a failure that names another file (Firefox names the dependency that failed) asks for the loader’s own file again, never that one', async () => {
		vi.stubGlobal('location', new URL('https://shop.test/cart'));
		const own = 'https://shop.test/_app/immutable/chunks/hydrate-core.js';
		const dependency = new TypeError(
			'error loading dynamically imported module: https://shop.test/_app/immutable/chunks/shared.js'
		);
		const asked: string[] = [];
		const fresh = vi.fn(async (url: string) => {
			asked.push(url);
			return 'core';
		});
		const load = import_again(() => Promise.reject(dependency), fresh, own);
		await expect(load()).rejects.toBe(dependency);
		await load();
		expect(asked).toEqual([`${own}?og-retry=1`]);
		vi.unstubAllGlobals();
	});

	it('a loader that does not know its own file never asks for the file a failure names', async () => {
		vi.stubGlobal('location', new URL('https://shop.test/cart'));
		const fresh = vi.fn();
		const plain = vi
			.fn<() => Promise<string>>()
			.mockRejectedValueOnce(CHROMIUM)
			.mockResolvedValue('core');
		const load = import_again(plain, fresh);
		await expect(load()).rejects.toBe(CHROMIUM);
		await expect(load()).resolves.toBe('core');
		expect(fresh).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});

	it('a file named relative to the loader’s module is asked for at that module’s URL', async () => {
		const asked: string[] = [];
		const fresh = vi.fn(async (url: string) => {
			asked.push(url);
			return 'nav';
		});
		const load = import_again(
			() => Promise.reject(SAFARI),
			fresh,
			'./chunks/nav.js',
			'https://cdn.shop.test/_app/immutable/og-runtime.js'
		);
		await expect(load()).rejects.toBe(SAFARI);
		await expect(load()).resolves.toBe('nav');
		expect(asked).toEqual(['https://cdn.shop.test/_app/immutable/chunks/nav.js?og-retry=1']);
	});

	it('a failed retry fails its caller at once; a call while its verdict is out waits for it, then asks again (#392)', async () => {
		const file = 'https://shop.test/_app/immutable/chunks/nav.js';
		const asked: string[] = [];
		const fresh = vi.fn(async (url: string) => {
			asked.push(url);
			if (asked.length === 1)
				throw new TypeError(`Failed to fetch dynamically imported module: ${url}`);
			return 'nav';
		});
		const load = import_again(() => Promise.reject(SAFARI), fresh, file);
		await expect(load()).rejects.toBe(SAFARI);
		// (no timing entry ever lands for the retry, as in WebKit for a dropped download: its verdict
		// waits out the entry wait)
		vi.useFakeTimers();
		try {
			await expect(load()).rejects.toThrow('og-retry=1');
			const next = load();
			expect(asked).toHaveLength(1);
			await vi.runAllTimersAsync();
			await expect(next).resolves.toBe('nav');
		} finally {
			vi.useRealTimers();
		}
		expect(asked).toEqual([`${file}?og-retry=1`, `${file}?og-retry=2`]);
	});

	it('the page says it needs a reload exactly once, however many retries fail with their own file loaded', async () => {
		vi.resetModules();
		const { import_again, on_reload_needed } = await import('../src/runtime/import-again.ts');
		const said: string[] = [];
		on_reload_needed((url) => said.push(url));
		// (every retry's own file came: a 200 in the timeline, so each failure is a dependency's)
		const entries = vi
			.spyOn(performance, 'getEntriesByName')
			.mockImplementation(
				(name) =>
					(name.includes('og-retry')
						? [{ responseStatus: 200, responseStart: 1 }]
						: []) as unknown as PerformanceEntryList
			);
		try {
			const dep = (url: string) =>
				new TypeError(`Failed to fetch dynamically imported module: ${url}`);
			const loaders = ['a.js', 'b.js', 'c.js'].map((name) => {
				const file = `https://shop.test/_app/immutable/chunks/${name}`;
				return import_again(
					() => Promise.reject(dep(file)),
					async (url: string) => {
						throw dep(url);
					},
					file
				);
			});
			for (const load of loaders) {
				await expect(load()).rejects.toThrow(TypeError);
				await expect(load()).rejects.toThrow('og-retry=1');
				// (the verdict landed: stuck now, every later call fails at once)
				await expect(load()).rejects.toThrow('og-retry=1');
				await expect(load()).rejects.toThrow('og-retry=1');
			}
			expect(said).toEqual(['https://shop.test/_app/immutable/chunks/a.js?og-retry=1']);
		} finally {
			entries.mockRestore();
			on_reload_needed(() => {});
		}
	});

	it('a retry the server answered with a 404, timed as WebKit does (a response start, no status), is no stuck loader: no reload is asked for, and the next call asks again (#2325)', async () => {
		const said: string[] = [];
		on_reload_needed((url) => said.push(url));
		const entries = vi
			.spyOn(performance, 'getEntriesByName')
			.mockImplementation(
				(name) =>
					(name.includes('og-retry')
						? [{ responseStart: 1 }]
						: []) as unknown as PerformanceEntryList
			);
		const fetched = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => new Response('not found', { status: 404 }));
		const moves: string[] = [];
		const off = observe((name, from, to) => {
			if (name === 'import-again') moves.push(`${from.kind} -> ${to ? to.kind : 'stopped'}`);
		});
		try {
			const file = 'https://shop.test/_app/immutable/chunks/gone-2325.js';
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
			expect(asked, 'each call asks again').toEqual([`${file}?og-retry=1`, `${file}?og-retry=2`]);
		} finally {
			off();
			entries.mockRestore();
			fetched.mockRestore();
			on_reload_needed(() => {});
		}
	});

	it('a status read that gets no response leaves the loader asking again, never stuck (#2325)', () =>
		asks_again_after('no-response', () => Promise.reject(new TypeError('Load failed'))));

	it('a status read that gets no answer in its wait, and is called off leaves the loader asking again, never stuck (#2325)', () =>
		asks_again_after(
			'no-answer',
			(_url: unknown, init?: RequestInit) =>
				new Promise<Response>((_, reject) =>
					init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))
				)
		));

	/** A loader whose WebKit-timed retries get `answer` when their status is read: never stuck, and
	 *  each call asks again. */
	async function asks_again_after(
		label: string,
		answer: (url: unknown, init?: RequestInit) => Promise<Response>
	): Promise<void> {
		{
			const entries = vi
				.spyOn(performance, 'getEntriesByName')
				.mockImplementation(
					(name) =>
						(name.includes('og-retry')
							? [{ responseStart: 1 }]
							: []) as unknown as PerformanceEntryList
				);
			const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(answer as typeof fetch);
			const moves: string[] = [];
			const off = observe((name, from, to) => {
				if (name === 'import-again') moves.push(`${from.kind} -> ${to ? to.kind : 'stopped'}`);
			});
			vi.useFakeTimers();
			try {
				const file = `https://shop.test/_app/immutable/chunks/no-status-${label}.js`;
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
				const next = expect(load()).rejects.toBe(SAFARI);
				await vi.runAllTimersAsync();
				await next;
				expect(moves, 'never stuck').not.toContain('failed -> stuck');
				expect(asked).toEqual([`${file}?og-retry=1`, `${file}?og-retry=2`]);
			} finally {
				vi.useRealTimers();
				off();
				entries.mockRestore();
				fetched.mockRestore();
			}
		}
	}

	it('a retry whose own file came (timed as WebKit does) and still failed is stuck once a read of the file says it is there: a dependency failed (#2325)', async () => {
		const moves: string[] = [];
		const off = observe((name, from, to) => {
			if (name === 'import-again') moves.push(`${from.kind} -> ${to ? to.kind : 'stopped'}`);
		});
		const entries = vi
			.spyOn(performance, 'getEntriesByName')
			.mockImplementation(
				(name) =>
					(name.includes('og-retry')
						? [{ responseStart: 1 }]
						: []) as unknown as PerformanceEntryList
			);
		const fetched = vi
			.spyOn(globalThis, 'fetch')
			.mockImplementation(async () => new Response('export {}', { status: 200 }));
		try {
			const file = 'https://shop.test/_app/immutable/chunks/dep-2325.js';
			const load = import_again(
				() => Promise.reject(SAFARI),
				async () => {
					throw SAFARI;
				},
				file
			);
			await expect(load()).rejects.toBe(SAFARI);
			await expect(load()).rejects.toBe(SAFARI);
			await vi.waitFor(() => expect(moves).toContain('failed -> stuck'));
		} finally {
			off();
			entries.mockRestore();
			fetched.mockRestore();
		}
	});

	it('a retry already out when another got stuck still lands: the file loaded after all, and every later call is that load', async () => {
		const file = 'https://shop.test/_app/immutable/chunks/late.js';
		// (retry 1's own file came, so its failure is a dependency's: stuck; retry 2 is still out)
		const entries = vi
			.spyOn(performance, 'getEntriesByName')
			.mockImplementation(
				(name) =>
					(name.includes('og-retry=1')
						? [{ responseStatus: 200, responseStart: 1 }]
						: []) as unknown as PerformanceEntryList
			);
		const moves: string[] = [];
		const off = observe((name, from, to) => {
			if (name === 'import-again') moves.push(`${from.kind} -> ${to ? to.kind : 'stopped'}`);
		});
		on_reload_needed(() => {});
		try {
			let land!: (value: string) => void;
			const late = new Promise<string>((resolve) => (land = resolve));
			const fresh = async (url: string) => {
				if (url.includes('og-retry=1'))
					throw new TypeError(`Failed to fetch dynamically imported module: ${url}`);
				return late;
			};
			const load = import_again(
				() => Promise.reject(new TypeError(`Failed to fetch dynamically imported module: ${file}`)),
				fresh,
				file
			);
			await expect(load()).rejects.toThrow(TypeError);
			const first = load();
			const second = load();
			await expect(first).rejects.toThrow('og-retry=1');
			// (the verdict: its own file came)
			await vi.waitFor(() => expect(moves).toContain('failed -> stuck'));
			land('late');
			await expect(second).resolves.toBe('late');
			await expect(load()).resolves.toBe('late');
			expect(moves.at(-1)).toBe('stuck -> loaded');
		} finally {
			off();
			entries.mockRestore();
		}
	});

	it('a file given as the page names it (an island entry, root-relative, no base) fails with the import’s own error and is asked for at the page’s origin', async () => {
		vi.stubGlobal('location', new URL('https://shop.test/cart'));
		const asked: string[] = [];
		const fresh = vi.fn(async (url: string) => {
			asked.push(url);
			return 'island';
		});
		const load = import_again(() => Promise.reject(CHROMIUM), fresh, '/@id/island/a1.js');
		// (the dev watchdog and the error report read this error: it must stay the failed import)
		await expect(load()).rejects.toBe(CHROMIUM);
		await expect(load()).resolves.toBe('island');
		expect(asked).toEqual(['https://shop.test/@id/island/a1.js?og-retry=1']);
		vi.unstubAllGlobals();
	});

	it('a known file whose module threw (not a download) is not asked for again (#383)', async () => {
		vi.stubGlobal('location', new URL('https://shop.test/cart'));
		const fresh = vi.fn();
		const thrown = new TypeError('undefined is not a function');
		const plain = vi.fn<() => Promise<string>>().mockRejectedValue(thrown);
		const load = import_again(plain, fresh, 'https://shop.test/_app/immutable/entry/island.js');
		await expect(load()).rejects.toBe(thrown);
		await expect(load()).rejects.toBe(thrown);
		expect(fresh).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});

	it('with flights({ retry: download }): one dropped download is invisible to the caller', async () => {
		const core = flights({
			run: import_again(
				() => Promise.reject(CHROMIUM),
				async () => 'core',
				'https://shop.test/_app/immutable/chunks/DmQpvhkC.js'
			),
			retry: download
		});
		await expect(core.get()).resolves.toBe('core');
	});
});

// A peer's island (fragment federation) is a file on the peer's origin. One dropped download of it
// must be asked again like the app's own (#956). The retry goes only where the first load went: the
// origin of the file the caller asked for, never one an error's text names.
describe("a peer's island file", () => {
	const PEER_FILE = 'https://peer.test/_app/immutable/og-region.f1f4e2e5072e.4zu2V8jT.js';
	const dropped = (url: string) =>
		new TypeError(`Failed to fetch dynamically imported module: ${url}`);

	it('a dropped download is asked for again under a new URL, on the peer’s origin', async () => {
		vi.stubGlobal('location', new URL('https://shop.test/p3'));
		const asked: string[] = [];
		const fresh = vi.fn(async (url: string) => {
			asked.push(url);
			return 'island';
		});
		const load = import_again(() => Promise.reject(dropped(PEER_FILE)), fresh, PEER_FILE);
		await expect(load()).rejects.toThrow(PEER_FILE);
		await expect(load()).resolves.toBe('island');
		expect(asked).toEqual([`${PEER_FILE}?og-retry=1`]);
		vi.unstubAllGlobals();
	});

	it('Safari’s failure, which names no URL: the asked file again, on the peer’s origin', async () => {
		vi.stubGlobal('location', new URL('https://shop.test/p3'));
		const asked: string[] = [];
		const fresh = vi.fn(async (url: string) => {
			asked.push(url);
			return 'island';
		});
		const load = import_again(() => Promise.reject(SAFARI), fresh, PEER_FILE);
		await expect(load()).rejects.toBe(SAFARI);
		await expect(load()).resolves.toBe('island');
		expect(asked).toEqual([`${PEER_FILE}?og-retry=1`]);
		vi.unstubAllGlobals();
	});

	it('asks again only for the asked file, whatever URL the error names (#385, #956)', async () => {
		vi.stubGlobal('location', new URL('https://shop.test/p3'));
		const asked: string[] = [];
		const fresh = vi.fn(async (url: string) => {
			asked.push(url);
			return 'island';
		});
		// (a file the asked one imports, on the peer's origin: the asked file is what is loaded again)
		const dep = 'https://peer.test/_app/immutable/chunks/dep.js';
		const load = import_again(() => Promise.reject(dropped(dep)), fresh, PEER_FILE);
		await expect(load()).rejects.toThrow(dep);
		await expect(load()).resolves.toBe('island');
		expect(asked).toEqual([`${PEER_FILE}?og-retry=1`]);
		// a file that is not http(s) is never asked again by URL
		const odd = import_again(
			() => Promise.reject(dropped('data:text/javascript,0')),
			fresh,
			'data:text/javascript,0'
		);
		await expect(odd()).rejects.toThrow();
		await odd().catch(() => {});
		expect(asked).toEqual([`${PEER_FILE}?og-retry=1`]);
		vi.unstubAllGlobals();
	});

	it('an error naming a third origin never sends the retry there: the asked file is asked again', async () => {
		vi.stubGlobal('location', new URL('https://shop.test/p3'));
		const asked: string[] = [];
		const fresh = vi.fn(async (url: string) => {
			asked.push(url);
			return 'island';
		});
		const load = import_again(
			() => Promise.reject(dropped('https://evil.test/x.js')),
			fresh,
			PEER_FILE
		);
		await expect(load()).rejects.toThrow('evil.test');
		await load().catch(() => {});
		for (const url of asked) expect(new URL(url).origin).not.toBe('https://evil.test');
		vi.unstubAllGlobals();
	});
});
