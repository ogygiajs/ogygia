import { afterEach, expect, it, vi } from 'vitest';
import { Downloads } from '@ogygia/tooling/vitest/downloads';
import { import_file } from '../../src/runtime/import-again.ts';
import { code_url_or_refuse } from '../../src/runtime/code-origins.ts';

const downloads = new Downloads();

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("a failed island file waits for its download's late entry, in the loader's record too, and is not asked again", async () => {
	const url = code_url_or_refuse(
		new URL('./fixtures/chunks/RecordLate404.js', import.meta.url).href
	);
	const held: PerformanceEntry[] = [];
	let hand_on: ((entries: PerformanceEntry[]) => void) | null = null;
	let holding = true;
	const Real = PerformanceObserver;
	class Late extends Real {
		constructor(heard: PerformanceObserverCallback) {
			const pass = (entries: PerformanceEntry[], observer: PerformanceObserver) =>
				heard({ getEntries: () => entries } as PerformanceObserverEntryList, observer);
			super((list, observer) => {
				const now = list.getEntries().filter((e) => {
					if (holding && e.name === url) held.push(e);
					return !(holding && e.name === url);
				});
				if (now.length > 0) pass(now, observer);
			});
			hand_on = (entries) => pass(entries, this);
		}
	}
	vi.stubGlobal('PerformanceObserver', Late);
	const real = performance.getEntriesByName.bind(performance);
	let read = (): void => {};
	const first_read = new Promise<void>((resolve) => (read = resolve));
	vi.spyOn(performance, 'getEntriesByName').mockImplementation((name: string, type?: string) => {
		if (name !== url) return real(name, type);
		read();
		return holding ? [] : real(name, type);
	});
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });

	const loading = import_file(url).then(
		() => 'loaded',
		(error: unknown) => error
	);
	await first_read;
	await vi.advanceTimersByTimeAsync(100);
	holding = false;
	expect(hand_on, "the loader's record is the observer this test holds").not.toBeNull();
	hand_on!(held.splice(0));

	expect(await loading, 'the 404 reaches the caller').toBeInstanceOf(Error);
	const asked = downloads.named('RecordLate404.js');
	expect(
		asked.filter((e) => e.name.includes('og-retry')),
		'a file the server answered for is not asked again'
	).toHaveLength(0);
});
