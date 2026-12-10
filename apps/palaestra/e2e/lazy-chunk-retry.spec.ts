// LAZY CHUNKS THAT FAIL (#201, #237, #238, #261, #262). The runtime loads its lazy pieces (the hydrate core,
// devalue, the interaction replay, a transportable class's module, the router's navigation) on the
// first use that needs each. On a flaky mobile network that first download can fail. It must never
// break every later use in the tab: a dropped download is tried again, and a use after a failed one
// loads it afresh.
//
// Each test drops the first N downloads of one chunk at the network (the browser sees a failed
// fetch, as on a dropped connection), found by what only that chunk carries in a production build.
// Against the built palaestra (/lazy-retry, /lazy-retry-class, /router-links).
//
// What the browser does, measured here: a module whose download failed stays failed in its module
// map for the life of the page; a second import() of the same URL fails without a request. The
// runtime asks for a failed lazy chunk again under a fresh URL (runtime/import-again.ts). A failed
// chunk SHARED with others (imported statically) cannot be asked for again at all.
// Usage: pnpm exec playwright test lazy-chunk-retry
import { expect, test, type ConsoleMessage, type Page, type Route } from '@playwright/test';
import { check, moves, replayed_once, while_open } from '@ogygia/tooling/e2e';
import { console_text } from '@ogygia/tooling/e2e/browsers.ts';

/** Keeps an error message's own text in every engine (Firefox's console text of an Error is its
 *  class, without the message code the tests look for). */
function log_error(m: ConsoleMessage, logged: string[]): void {
	if (m.type() !== 'error') return;
	const read = console_text(m).then((t) => void logged.push(t));
	let pending = reading.get(logged);
	if (!pending) reading.set(logged, (pending = []));
	pending.push(read);
}

/** The console reads still out for each list (`console_text` awaits the page for each argument). */
const reading = new WeakMap<string[], Promise<void>[]>();

/** Every error the page logged so far is in `logged`: a check that reads it once (not a poll) waits
 *  for the reads still out first. */
async function all_logged(logged: string[]): Promise<string[]> {
	await Promise.all(reading.get(logged) ?? []);
	return logged;
}

/** The shortest wait a page's retry takes after a failed load: the 500 ms backoff, cut by up to
 *  half (less a little for the time a request takes to reach the route). */
const BACKOFF_FLOOR_MS = 240;

/** What only each chunk carries in a production build. */
const CHUNKS = {
	/** the foreign-mutation detector's message code, kept in production */
	'hydrate core': 'hydration_discarded',
	/** devalue's own parse error */
	devalue: 'Invalid circular reference',
	/** the replay restores a field's selection */
	'interaction replay': 'setSelectionRange',
	/** the router's navigation (runtime/router-nav.ts): the server-delta header it sends */
	navigation: 'x-ogygia-known',
	/** a transportable class's lazy load (runtime/wire-classes.ts): the small chunk that re-exports
	 *  it, the one its loader imports (the class itself sits in a chunk the page's own node shares) */
	'class module': /export\{\w+ as RetryStamp\}from/,
	/** Svelte's client runtime: a static import of the hydrate core and of every island's code */
	svelte: 'svelte.dev/e/'
} as const;

type Chunk = keyof typeof CHUNKS;

/** Drops the first `times` downloads of `chunk` (or of the file whose path ends with `file`).
 *  Returns how many were dropped and served. */
async function drop(page: Page, chunk: Chunk | { file: string }, times: number) {
	const seen = { dropped: 0, served: 0 };
	const mark = typeof chunk === 'string' ? CHUNKS[chunk] : null;
	const is_it = (path: string, body: string) =>
		typeof chunk !== 'string'
			? path.endsWith(chunk.file)
			: typeof mark === 'string'
				? body.includes(mark)
				: mark!.test(body);
	await page.route(
		(url) => url.pathname.endsWith('.js'),
		while_open(async (route) => {
			const response = await test_fetch(route);
			const body = await response.text();
			if (is_it(new URL(route.request().url()).pathname, body)) {
				if (seen.dropped < times) {
					seen.dropped++;
					return route.abort('failed');
				}
				seen.served++;
			}
			// (served by the network, not fulfilled: WebKit gives a fulfilled response a timing entry
			// with no response start, which the runtime reads as "no response came")
			return route.continue();
		})
	);
	return seen;
}

/** The body of the file a route asks for, read with `GET` whatever its method: the runtime reads a
 *  file's status with `HEAD` where the engine's timing does not say it (WebKit), and that request
 *  must be routed as the file's. */
async function file_body(route: Route): Promise<string> {
	return (await test_fetch(route, { method: 'GET' })).text();
}

/** The test's own read of a file from the preview server, asked again once when that connection
 *  resets: the page never sees this read, so a reset here is not a drop the page should handle. */
async function test_fetch(route: Route, init?: Parameters<Route['fetch']>[0]) {
	try {
		return await route.fetch(init);
	} catch (e) {
		if (!(e instanceof Error) || !/ECONNRESET|socket hang up/.test(e.message)) throw e;
		return route.fetch(init);
	}
}

/** Whether the route is a download of the file (`GET`), not a read of its status (`HEAD`). */
const downloads_file = (route: Route): boolean => route.request().method() === 'GET';

/** The page's uncaught errors (an unhandled rejection is one). */
function errors(page: Page): string[] {
	const out: string[] = [];
	page.on('pageerror', (e) => out.push(String(e)));
	return out;
}

const region_of = (page: Page, label: string) =>
	page.locator(`ogygia-region:has([data-dated-counter="${label}"])`);

async function hydrated(page: Page, label: string, timeout = 4000): Promise<boolean> {
	return region_of(page, label)
		.and(page.locator('[data-hydrated]'))
		.waitFor({ timeout })
		.then(
			() => true,
			() => false
		);
}

async function counts(page: Page, label: string): Promise<boolean> {
	const button = page.locator(`[data-dated-counter="${label}"] button`);
	await button.click();
	return (await button.innerText()).includes('count is 1');
}

test.describe('lazy chunks that fail once are loaded again (#201)', () => {
	test('the hydrate core dropped once: the first wake still hydrates', async ({ page }) => {
		const thrown = errors(page);
		const seen = await drop(page, 'hydrate core', 1);
		await page.goto('/lazy-retry');
		check('the near island hydrated', await hydrated(page, 'near'));
		check('it counts', await counts(page, 'near'));
		check(
			'the hydrate core was dropped once, then loaded',
			seen.dropped === 1 && seen.served >= 1,
			JSON.stringify(seen)
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('the hydrate core dropped twice (a wake’s load and its fresh-URL retry): the island still wakes on its backoff (#2271)', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const seen = await drop(page, 'hydrate core', 2);
		await page.goto('/lazy-retry');
		check('the near island hydrated', await hydrated(page, 'near', 5000));
		check('it counts', await counts(page, 'near'));
		check(
			'nothing said: a dropped download is tried again',
			!logged.some((t) => t.includes('island_load_failed')),
			logged.join('\n')
		);
		check(
			'dropped twice, then served',
			seen.dropped === 2 && seen.served >= 1,
			JSON.stringify(seen)
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('the hydrate core dropped until the wake’s three tries run out (six downloads, 0.5 s and 1 s apart): the next wake loads it afresh', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const seen = await drop(page, 'hydrate core', 6);
		await page.goto('/lazy-retry');
		await expect.poll(() => logged.some((t) => t.includes('island_load_failed'))).toBe(true);
		check('the near island did not hydrate', !(await hydrated(page, 'near', 500)));
		// a later wake, in the same tab
		await page.locator('[data-dated-counter="far"]').scrollIntoViewIfNeeded();
		check('the far island hydrated', await hydrated(page, 'far'));
		check('it counts', await counts(page, 'far'));
		check(
			'dropped six times, then served',
			seen.dropped === 6 && seen.served >= 1,
			JSON.stringify(seen)
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	// devalue is not a chunk of its own in a Kit app: it shares one with Kit's client, which other
	// chunks import statically. A SHARED chunk that failed stays failed for the life of the page in
	// Chromium and Firefox (no URL trick reaches a static import), so its islands cannot wake until a
	// reload. What the runtime owes then: say so for each wake, leave nothing uncaught, hang nothing.
	test('devalue’s shared chunk dropped: each wake that needs it says so, nothing uncaught', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const seen = await drop(page, 'devalue', 1);
		await page.goto('/lazy-retry');
		await expect.poll(() => seen.dropped).toBe(1);
		await expect
			.poll(() => logged.filter((t) => t.includes('island_load_failed')).length)
			.toBeGreaterThan(0);
		await page.locator('[data-dated-counter="far"]').scrollIntoViewIfNeeded();
		// the far wake settles too (reported, not left pending): a second report
		await expect
			.poll(() => logged.filter((t) => t.includes('island_load_failed')).length)
			.toBeGreaterThan(1);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('the hydrate core dropped until a wake’s three tries run out (six downloads): a click wake after it lands its click', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const seen = await drop(page, 'hydrate core', 6);
		await page.goto('/lazy-retry');
		await expect.poll(() => seen.dropped).toBe(6);
		// (the wake fails once its retry is known to have got no response: in WebKit, which gives a
		// dropped download no timing entry, only after the runtime's wait for one runs out)
		await expect.poll(() => logged.some((t) => t.includes('island_load_failed'))).toBe(true);
		await page.locator('[data-i-btn]').click();
		check('the click replayed once the island woke', await replayed_once(page));
		check(
			'dropped six times, then served',
			seen.dropped === 6 && seen.served >= 1,
			JSON.stringify(seen)
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('the interaction replay dropped twice: the click still lands, nothing uncaught', async ({
		page
	}) => {
		const thrown = errors(page);
		const seen = await drop(page, 'interaction replay', 2);
		await page.goto('/lazy-retry');
		await page.waitForTimeout(300);
		await page.locator('[data-i-btn]').click();
		// @why the replay waits out the backoff of each dropped download, past a fixed wait on a loaded Firefox; the island's wake is the event its replay follows (test: lazy-chunk-retry.spec.ts › the interaction replay dropped twice: the click still lands, nothing uncaught)
		await page.locator('ogygia-region[data-hydrated]:has([data-i-btn])').waitFor();
		check(
			'the click replayed',
			await replayed_once(page),
			`count ${await page.locator('[data-i-count]').textContent()}, ${JSON.stringify(seen)}`
		);
		check(
			'dropped twice, then served',
			seen.dropped === 2 && seen.served >= 1,
			JSON.stringify(seen)
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});
});

// A TRANSPORTABLE CLASS'S MODULE (#237): an island whose props carry an instance loads the class's
// module before it decodes them (runtime/wire-classes.ts). A failed load must not be kept: the
// decode of the wake it failed for says which class is missing, and the next wake loads it afresh.
test.describe('a class module that fails once is loaded again (#237)', () => {
	const stamp_region = (page: Page, label: string) =>
		page.locator(`ogygia-region:has([data-stamp-counter="${label}"])`);
	const stamp_hydrated = (page: Page, label: string, timeout = 4000) =>
		stamp_region(page, label)
			.and(page.locator('[data-hydrated]'))
			.waitFor({ timeout })
			.then(
				() => true,
				() => false
			);
	const stamp_counts = async (page: Page, label: string) => {
		const button = page.locator(`[data-stamp-counter="${label}"] button`);
		await button.click();
		return (await button.innerText()).includes('count is 1');
	};

	test('dropped once: the first wake still decodes its class', async ({ page }) => {
		const thrown = errors(page);
		const seen = await drop(page, 'class module', 1);
		await page.goto('/lazy-retry-class');
		check('the near island hydrated', await stamp_hydrated(page, 'near'));
		check('it counts', await stamp_counts(page, 'near'));
		check(
			'the class module was dropped once, then loaded',
			seen.dropped === 1 && seen.served >= 1,
			JSON.stringify(seen)
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('dropped twice while online (#2280): the wake tries again on its backoff, and the near island still hydrates', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const seen = await drop(page, 'class module', 2);
		await page.goto('/lazy-retry-class');
		check('the near island hydrated', await stamp_hydrated(page, 'near', 10_000));
		check('it counts', await stamp_counts(page, 'near'));
		check(
			'nothing said: the class came on a later try',
			!(await all_logged(logged)).some((t) => t.includes('transportable_class_missing')),
			logged.join('\n')
		);
		// a later wake, in the same tab
		await page.locator('[data-stamp-counter="far"]').scrollIntoViewIfNeeded();
		check('the far island hydrated', await stamp_hydrated(page, 'far'));
		check(
			'dropped twice, then served',
			seen.dropped === 2 && seen.served >= 1,
			JSON.stringify(seen)
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('dropped every time: once its tries run out the wake names the class, exactly once, and its HTML stays', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const seen = await drop(page, 'class module', 1_000);
		await page.goto('/lazy-retry-class');
		await expect
			.poll(() => logged.some((t) => t.includes('transportable_class_missing')), {
				timeout: 15_000
			})
			.toBe(true);
		// (a little longer, so a late second report is heard too)
		await page.waitForTimeout(1_500);
		const said = (await all_logged(logged)).filter((t) =>
			t.includes('transportable_class_missing')
		);
		check('said exactly once', said.length === 1, said.join('\n'));
		check('the near island did not hydrate', !(await stamp_hydrated(page, 'near', 500)));
		check(
			'three wakes, each a load and its fresh-URL retry',
			seen.dropped === 6 && seen.served === 0,
			JSON.stringify(seen)
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('answered with a 404: the wake names the class at once, with no try after its backoff', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const seen = { missing: 0 };
		await page.route(
			(url) => url.pathname.endsWith('.js'),
			while_open(async (route) => {
				if (CHUNKS['class module'].test(await file_body(route))) {
					if (downloads_file(route)) seen.missing++;
					// (the server's own 404, not a fulfilled one: WebKit gives a fulfilled response a
					// timing entry with no response start)
					return route.continue({
						url: new URL('/no-such-class-2280.js', route.request().url()).href
					});
				}
				return route.continue();
			})
		);
		await page.goto('/lazy-retry-class');
		await expect
			.poll(() => logged.some((t) => t.includes('transportable_class_missing')))
			.toBe(true);
		// well past its first backoff (0.5 s)
		await page.waitForTimeout(1_500);
		check('the near island did not hydrate', !(await stamp_hydrated(page, 'near', 500)));
		check('one wake: a load and its fresh-URL retry', seen.missing === 2, JSON.stringify(seen));
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});
});

// A TRANSPORTABLE CLASS ABOVE THE ISLAND (#2289): one the page sets as context, or one its load
// returns in the page seed. Every island's wake reads both, whether it reads the class or not. The
// page owns the class's tries: a module that drops while online is tried again on `region_fetch`'s
// backoff, and waits for the network while offline; one that never comes, or that got an answer and
// still failed, is said once for the page, and its value fails where it is read (#2296): a region
// that reads it does not wake (a live one fails at its read), and every other region wakes. A
// navigation or a refresh that brings a seed holding one settles it the same way before it reads the
// seed, and the next page tries a dropped class afresh.
test.describe('a class in the page context or seed whose module drops is tried again (#2289)', () => {
	/** The errors said for the class, each a line: the page's, and each region's that failed for it. */
	const said = async (logged: string[]) =>
		(await all_logged(logged)).filter((t) => t.includes('transportable_class_missing'));
	/** The lines the page said for the class (not a region's failure that carries it). */
	const page_said = async (logged: string[]) =>
		(await said(logged)).filter(
			(t) => !t.includes('island_hydrate_failed') && !t.includes('region_rerender_failed')
		);
	/** The woken regions taken down for a render that threw, each a line. */
	const renders_failed = async (logged: string[]) =>
		(await all_logged(logged)).filter((t) => t.includes('region_rerender_failed'));
	/** The regions that failed to wake for the class, each a line. */
	const readers_failed = async (logged: string[]) =>
		(await all_logged(logged)).filter(
			(t) => t.includes('island_hydrate_failed') && t.includes('transportable_class_missing')
		);
	/** The lines that ask for a reload (a loader stuck on a chunk). */
	const reloads_asked = async (logged: string[]) =>
		(await all_logged(logged)).filter((t) => t.includes('chunk_reload_needed'));
	/** Every download of the class module: when each was asked for (ms after the first), and those
	 *  `drop` fails at the network (it is asked how long after the previous load was dropped or
	 *  served this one was asked for; null for the first). */
	const class_downloads = async (page: Page, drop: (since_last: number | null) => boolean) => {
		const seen = { at: [] as number[], served: [] as number[], dropped: 0 };
		let first: number | null = null;
		let last_done: number | null = null;
		await page.route(
			(url) => url.pathname.endsWith('.js'),
			while_open(async (route) => {
				const asked = Date.now();
				const response = await test_fetch(route);
				if (CHUNKS['class module'].test(await response.text())) {
					first ??= asked;
					const ms = asked - first;
					seen.at.push(ms);
					const dropped = drop(last_done === null ? null : asked - last_done);
					last_done = Date.now();
					if (dropped) {
						seen.dropped++;
						return route.abort('failed');
					}
					seen.served.push(ms);
				}
				return route.continue();
			})
		);
		return seen;
	};
	/** Answers every load of the class's module with the server's own 404; counts the loads. */
	const answer_404 = async (page: Page) => {
		const asked = { n: 0 };
		await page.route(
			(url) => url.pathname.endsWith('.js'),
			while_open(async (route) => {
				if (CHUNKS['class module'].test(await file_body(route))) {
					if (downloads_file(route)) asked.n++;
					return route.continue({
						url: new URL('/no-such-class-2289.js', route.request().url()).href
					});
				}
				return route.continue();
			})
		);
		return asked;
	};
	const stamp_region = (page: Page, label: string) =>
		page.locator(`ogygia-region:has([data-stamp-counter="${label}"])`);
	const stamp_hydrated = (page: Page, label: string, timeout = 4000) =>
		stamp_region(page, label)
			.and(page.locator('[data-hydrated]'))
			.waitFor({ timeout })
			.then(
				() => true,
				() => false
			);
	/** The button's text after one click: the count, and the class's own text when it decoded. */
	const after_click = async (page: Page, label: string) => {
		const button = page.locator(`[data-stamp-counter="${label}"] button`);
		await button.click();
		await expect(button).toContainText('count is 1');
		return button.innerText();
	};

	for (const from of ['context', 'seed'] as const) {
		test(`in the ${from}, every download before the page's backoff dropped: no load alone heals it, the page tries again after its backoff, and the island holds the class`, async ({
			page
		}) => {
			const thrown = errors(page);
			const logged: string[] = [];
			page.on('console', (m) => log_error(m, logged));
			// @why a window of real time from the first load overlapped the page's backoff (500 ms, cut by up to half), so a retry at 298 ms was dropped and its twin at 303 ms served; the loads are dropped until one is asked for a backoff after the last one failed (test: lazy-chunk-retry.spec.ts › in the seed, every download before the page's backoff dropped: no load alone heals it, the page tries again after its backoff, and the island holds the class)
			let after_backoff = false;
			const seen = await class_downloads(page, (since_last) => {
				if (since_last !== null && since_last >= BACKOFF_FLOOR_MS) after_backoff = true;
				return !after_backoff;
			});
			await page.goto(`/lazy-retry-class-${from}`);
			check('the island hydrated', await stamp_hydrated(page, from, 10_000));
			const text = await after_click(page, from);
			check('it decoded the class', text.includes(`retry-stamp:${from}`), text);
			check('the island beside it hydrated', await stamp_hydrated(page, 'other'));
			check(
				'nothing said: the class came on a later try',
				(await said(logged)).length === 0,
				logged.join('\n')
			);
			const served_at = seen.at.indexOf(seen.served[0] ?? -1);
			check(
				'the loads at once all dropped, and one a backoff (500 ms, cut by up to half) after the last drop was served',
				seen.dropped >= 2 &&
					served_at >= 2 &&
					seen.served[0]! - seen.at[served_at - 1]! >= BACKOFF_FLOOR_MS,
				JSON.stringify(seen)
			);
			check('no uncaught error', thrown.length === 0, thrown.join('\n'));
		});

		test(`in the ${from}, dropped every time: once its tries run out the class is said once, the island that reads it fails, and the island beside it wakes (#2296)`, async ({
			page
		}) => {
			const thrown = errors(page);
			const logged: string[] = [];
			page.on('console', (m) => log_error(m, logged));
			const seen = await class_downloads(page, () => true);
			await page.goto(`/lazy-retry-class-${from}`);
			check('the island beside it hydrated', await stamp_hydrated(page, 'other', 15_000));
			await after_click(page, 'other');
			await expect.poll(async () => (await readers_failed(logged)).length).toBe(1);
			check('the island that reads it did not wake', !(await stamp_hydrated(page, from, 500)));
			// (a little longer, so a late second report is heard too)
			await page.waitForTimeout(1_500);
			const lines = await said(logged);
			check(
				'said exactly twice: once for the page, once for the island that read it',
				lines.length === 2,
				lines.join('\n')
			);
			check('as a network failure', lines.join('\n').includes('failure=dropped'), lines.join('\n'));
			check(
				'only the island that reads it failed, once',
				(await readers_failed(logged)).length === 1,
				logged.join('\n')
			);
			check(
				'its tries ran on the backoff: each load came its wait (500 then 1000 ms, each cut by up to half) after the one before',
				seen.at.length === 6 &&
					seen.at[2]! - seen.at[1]! >= 240 &&
					seen.at[4]! - seen.at[3]! >= 490 &&
					seen.served.length === 0,
				JSON.stringify(seen)
			);
			check(
				'the page’s tries alone, not one set per island: 3 loads of 2 downloads each',
				seen.at.length === 6,
				JSON.stringify(seen)
			);
			check('no uncaught error', thrown.length === 0, thrown.join('\n'));
		});

		test(`in the ${from}, answered with a 404: said once as a failure with an answer, at once, the island that reads it fails, and the island beside it wakes; no reload is asked for on any engine (#2296, #2325)`, async ({
			page
		}) => {
			const thrown = errors(page);
			const logged: string[] = [];
			page.on('console', (m) => log_error(m, logged));
			await answer_404(page);
			await page.goto(`/lazy-retry-class-${from}`);
			check('the island beside it hydrated', await stamp_hydrated(page, 'other'));
			await after_click(page, 'other');
			await expect.poll(async () => (await readers_failed(logged)).length).toBe(1);
			check('the island that reads it did not wake', !(await stamp_hydrated(page, from, 500)));
			await page.waitForTimeout(1_500);
			const lines = await said(logged);
			check(
				'said exactly twice: once for the page, once for the island that read it',
				lines.length === 2,
				lines.join('\n')
			);
			check(
				'as a failure with an answer',
				lines.join('\n').includes('failure=failed'),
				lines.join('\n')
			);
			check(
				'a 404 is no stuck loader: no reload is asked for',
				(await reloads_asked(logged)).length === 0,
				logged.join('\n')
			);
			check('no uncaught error', thrown.length === 0, thrown.join('\n'));
		});
	}

	test('a navigation to a seed that holds it, dropped every time: the kept island that reads it is taken down at its read and says so once, and the page says it once (#2296)', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		await drop(page, 'class module', 1_000);
		await page.goto('/lazy-retry-class-nav', { waitUntil: 'networkidle' });
		check('the island hydrated', await stamp_hydrated(page, 'kept'));
		await after_click(page, 'kept');
		await page.evaluate(() => ((window as unknown as { __same_doc: boolean }).__same_doc = true));
		await page.locator('[data-to-b]').click();
		await page.waitForSelector('#nav-b-heading', { timeout: 10_000 });
		const same_doc = await page.evaluate(
			() => (window as unknown as { __same_doc?: boolean }).__same_doc === true
		);
		check('a router navigation (no full load)', same_doc);
		await expect.poll(async () => (await page_said(logged)).length, { timeout: 15_000 }).toBe(1);
		await expect
			.poll(async () => (await renders_failed(logged)).length, { timeout: 10_000 })
			.toBe(1);
		await page.waitForTimeout(1_500);
		const lines = await page_said(logged);
		check('said exactly once for the page', lines.length === 1, lines.join('\n'));
		const failed = await renders_failed(logged);
		check(
			'the kept island was taken down once, with the class’s own error',
			failed.length === 1 && failed[0]!.includes('transportable_class_missing'),
			failed.join('\n')
		);
		await expect(stamp_region(page, 'kept').locator('button')).toHaveCount(0);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('two kept regions, a navigation makes the first one’s value fail: the first is taken down and says so once, and the one after it keeps updating on that navigation and the next (#2296)', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		await drop(page, 'class module', 1_000);
		await page.goto('/lazy-retry-class-pair', { waitUntil: 'networkidle' });
		check('the reader hydrated', await stamp_hydrated(page, 'reader'));
		check('the region beside it hydrated', await stamp_hydrated(page, 'beside'));
		const beside = page.locator('[data-stamp-counter="beside"] button');
		await expect(beside).toContainText('round a');
		await page.locator('[data-to-b]').click();
		await page.waitForSelector('#pair-b-heading', { timeout: 10_000 });
		await expect(beside, 'the region beside it updated on the failing navigation').toContainText(
			'round b',
			{ timeout: 15_000 }
		);
		const failed = async () =>
			(await all_logged(logged)).filter((t) => t.includes('region_rerender_failed'));
		await expect.poll(async () => (await failed()).length, { timeout: 15_000 }).toBe(1);
		await expect(
			stamp_region(page, 'reader').locator('button'),
			'the reader was taken down'
		).toHaveCount(0);
		await page.locator('[data-to-c]').click();
		await page.waitForSelector('#pair-c-heading', { timeout: 10_000 });
		await expect(beside, 'the region beside it updated on the next navigation').toContainText(
			'round c',
			{ timeout: 10_000 }
		);
		await page.waitForTimeout(1_000);
		const lines = await failed();
		check('the reader said its failure once', lines.length === 1, lines.join('\n'));
		check(
			'the reader’s failure carries the class’s own error',
			lines.every((t) => t.includes('transportable_class_missing')),
			lines.join('\n')
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('an island that reads the class only as it mounts, dropped every time: its wake fails and says so once, and the island beside it wakes and updates (#2296)', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		await class_downloads(page, () => true);
		await page.goto('/lazy-retry-class-mount');
		check('the island beside it hydrated', await stamp_hydrated(page, 'other', 15_000));
		await after_click(page, 'other');
		await expect.poll(async () => (await readers_failed(logged)).length).toBe(1);
		check('the island that reads it did not wake', !(await stamp_hydrated(page, 'mount', 500)));
		await page.waitForTimeout(1_500);
		check(
			'its wake failed once, and no render after a wake failed',
			(await readers_failed(logged)).length === 1 && (await renders_failed(logged)).length === 0,
			logged.join('\n')
		);
		const lines = await page_said(logged);
		check('the page said the class once', lines.length === 1, lines.join('\n'));
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('invalidateAll brings a seed that holds it, dropped every time: the island that reads it is taken down at its read and says so once, and the page says it once (#2296)', async ({
		page,
		context
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		await drop(page, 'class module', 1_000);
		await page.goto('/lazy-retry-class-refresh', { waitUntil: 'networkidle' });
		await page.waitForFunction(() => Symbol.for('ogygia.nav') in globalThis);
		check('the island hydrated', await stamp_hydrated(page, 'refresh'));
		await context.addCookies([
			{ name: 'retry-stamp-round', value: '1', url: new URL('/', page.url()).href }
		]);
		const refreshed = await page.evaluate(() =>
			(globalThis as unknown as Record<symbol, { invalidateAll(): Promise<void> }>)[
				Symbol.for('ogygia.nav')
			]
				.invalidateAll()
				.then(
					() => 'ok',
					(e: unknown) => `failed: ${String(e)}`
				)
		);
		check('the refresh ran', refreshed === 'ok', refreshed);
		await expect.poll(async () => (await page_said(logged)).length, { timeout: 15_000 }).toBe(1);
		await expect
			.poll(async () => (await renders_failed(logged)).length, { timeout: 10_000 })
			.toBe(1);
		await page.waitForTimeout(1_500);
		const lines = await page_said(logged);
		check('said exactly once for the page', lines.length === 1, lines.join('\n'));
		const failed = await renders_failed(logged);
		check(
			'the island was taken down once, with the class’s own error',
			failed.length === 1 && failed[0]!.includes('transportable_class_missing'),
			failed.join('\n')
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('a dropped class is given up for its page only: the next page that holds it tries it afresh, and says it again', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const seen = await class_downloads(page, () => true);
		await page.goto('/lazy-retry-class-nav/b', { waitUntil: 'networkidle' });
		await expect.poll(async () => (await page_said(logged)).length, { timeout: 15_000 }).toBe(1);
		await page.locator('[data-to-a]').click();
		await page.waitForSelector('[data-to-b]', { timeout: 10_000 });
		const before = seen.at.length;
		await page.locator('[data-to-b]').click();
		await page.waitForSelector('#nav-b-heading', { timeout: 15_000 });
		await expect.poll(async () => (await page_said(logged)).length, { timeout: 15_000 }).toBe(2);
		check(
			'the next page tried the class again',
			seen.at.length > before,
			JSON.stringify({ before, seen })
		);
		check(
			'nothing uncaught: a region that reads the value is taken down by its own boundary',
			thrown.length === 0,
			thrown.join('\n')
		);
	});

	test('a dropped class, page to page that both hold it (b → b2 → b): each page tries it afresh and says it once', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const seen = await class_downloads(page, () => true);
		await page.goto('/lazy-retry-class-nav/b', { waitUntil: 'networkidle' });
		await expect.poll(async () => (await page_said(logged)).length, { timeout: 15_000 }).toBe(1);
		const on_b = seen.at.length;
		await page.locator('[data-to-b2]').click();
		await page.waitForSelector('#nav-b2-heading', { timeout: 15_000 });
		await expect.poll(async () => (await page_said(logged)).length, { timeout: 15_000 }).toBe(2);
		check('b2 tried the class again', seen.at.length > on_b, JSON.stringify(seen));
		const on_b2 = seen.at.length;
		await page.locator('[data-to-b]').click();
		await page.waitForSelector('#nav-b-heading', { timeout: 15_000 });
		await expect.poll(async () => (await page_said(logged)).length, { timeout: 15_000 }).toBe(3);
		check('back on b, it tried the class again', seen.at.length > on_b2, JSON.stringify(seen));
		await page.waitForTimeout(1_500);
		check('said once per page', (await page_said(logged)).length === 3, logged.join('\n'));
		check(
			'nothing uncaught: a region that reads the value is taken down by its own boundary',
			thrown.length === 0,
			thrown.join('\n')
		);
	});

	test('the class in the page seed and in an island’s own props, dropped every time: said exactly three times, once for the page and once for each island that holds or reads it (#2296)', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const when: { at: number; text: string }[] = [];
		page.on('console', (m) => {
			if (m.type() !== 'error') return;
			const at = Date.now();
			void console_text(m).then((text) => {
				if (text.includes('transportable_class_missing')) when.push({ at, text });
			});
		});
		const seen = await class_downloads(page, () => true);
		await page.goto('/lazy-retry-class-both');
		await expect.poll(async () => (await said(logged)).length, { timeout: 20_000 }).toBe(3);
		const downloads = seen.at.length;
		// (a little longer, so a late fourth report is heard too)
		await page.waitForTimeout(3_000);
		const lines = await said(logged);
		check('said exactly three times', lines.length === 3, lines.join('\n'));
		const [first, , third] = when.sort((a, b) => a.at - b.at);
		check(
			'the islands failed at once once the page gave it up: no tries of their own',
			first !== undefined &&
				third !== undefined &&
				first.text.includes('failure=dropped') &&
				third.at - first.at < 1_000,
			JSON.stringify(when)
		);
		check('nothing more asked for', seen.at.length === downloads, JSON.stringify(seen));
		check(
			'once for the page, once for each island',
			lines.filter((t) => t.includes('failure=dropped')).length === 1 &&
				lines.filter((t) => t.includes('failure=load')).length === 2,
			lines.join('\n')
		);
		check(
			'the island that reads the seed did not hydrate',
			!(await stamp_hydrated(page, 'seed', 500))
		);
		check(
			'the island whose props hold it did not hydrate',
			!(await stamp_hydrated(page, 'props', 500))
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('the class in the page seed and in two islands’ own props, dropped every time: said exactly four times, once for the page and once per island that holds or reads it (#2296)', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		await class_downloads(page, () => true);
		await page.goto('/lazy-retry-class-three');
		await expect.poll(async () => (await said(logged)).length, { timeout: 20_000 }).toBe(4);
		// (a little longer, so a late fifth report is heard too)
		await page.waitForTimeout(3_000);
		const lines = await said(logged);
		check('said exactly four times', lines.length === 4, lines.join('\n'));
		check(
			'once for the page, once per island',
			lines.filter((t) => t.includes('failure=dropped')).length === 1 &&
				lines.filter((t) => t.includes('failure=load')).length === 3,
			lines.join('\n')
		);
		check(
			'the island that reads the seed did not hydrate',
			!(await stamp_hydrated(page, 'seed', 500))
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('a navigation called off after its page gave the class up says nothing: only a page that swaps in says it', async ({
		page,
		browserName
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const sheet = { held: false, release: () => {} };
		const class_asked = { n: 0 };
		await page.route(
			(url) => url.pathname.endsWith('.js') || url.pathname.endsWith('.css'),
			while_open(async (route) => {
				const body = await file_body(route);
				if (CHUNKS['class module'].test(body)) {
					if (downloads_file(route)) class_asked.n++;
					return route.continue({
						url: new URL('/no-such-class-2289.js', route.request().url()).href
					});
				}
				if (body.includes('called-off-mark') && !sheet.held) {
					sheet.held = true;
					await new Promise<void>((resolve) => (sheet.release = resolve));
				}
				return route.continue();
			})
		);
		await page.goto('/lazy-retry-class-refresh', { waitUntil: 'networkidle' });
		await page.waitForFunction(() => Symbol.for('ogygia.nav') in globalThis);
		type Nav = { goto(url: string): Promise<void> };
		const nav_to = (url: string) =>
			page.evaluate(
				(to) =>
					void (globalThis as unknown as Record<symbol, Nav>)
						[Symbol.for('ogygia.nav')]!.goto(to)
						.catch(() => {}),
				url
			);
		await nav_to('/lazy-retry-class-nav/called-off');
		await expect.poll(() => sheet.held, { timeout: 10_000 }).toBe(true);
		check('its page asked for the class', class_asked.n > 0, JSON.stringify(class_asked));
		await page.waitForTimeout(1_000);
		await nav_to('/lazy-retry-class-refresh?again');
		sheet.release();
		await page.waitForURL(/lazy-retry-class-refresh\?again/, { timeout: 10_000 });
		await page.waitForTimeout(1_500);
		check(
			'nothing said for the page that never showed',
			(await page_said(logged)).length === 0,
			logged.join('\n')
		);
		// the same page again: the called-off navigation left no give-up, so this page tries the class
		// itself, and, as it shows, says it
		const page_class_tries = async () =>
			new Set(
				[...((await moves(page)) ?? '').matchAll(/^page class#(\d+) idle -> loading$/gm)].map(
					(m) => m[1]
				)
			);
		const tried_before = await page_class_tries();
		const asked_before = class_asked.n;
		await nav_to('/lazy-retry-class-nav/called-off');
		await page.waitForSelector('.called-off-mark', { timeout: 10_000 });
		await expect.poll(async () => (await page_said(logged)).length, { timeout: 10_000 }).toBe(1);
		await page.waitForTimeout(1_500);
		const tried_after = await page_class_tries();
		check(
			'the page that showed tried the class again: the called-off navigation left no give-up',
			[...tried_after].some((id) => !tried_before.has(id)),
			JSON.stringify({ before: [...tried_before], after: [...tried_after] })
		);
		check(
			`the page that showed asked again on ${browserName}: the called-off navigation left no give-up, and a 404 leaves no stuck loader (#2325)`,
			class_asked.n > asked_before &&
				!/^import-again#\d+ failed -> stuck$/m.test((await moves(page)) ?? ''),
			JSON.stringify({ asked_before, after: class_asked.n })
		);
		check(
			'a 404 asks for no reload (#2325)',
			(await reloads_asked(logged)).length === 0,
			logged.join('\n')
		);
		check(
			'said once, by the page that showed',
			(await page_said(logged)).length === 1,
			logged.join('\n')
		);
		check(
			'nothing uncaught: a region that reads the value is taken down by its own boundary',
			thrown.length === 0,
			thrown.join('\n')
		);
	});

	test('a class whose download got an answer, page to page that both hold it (b → b2): given up once for the tab, said once on each page', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const asked = await answer_404(page);
		await page.goto('/lazy-retry-class-nav/b', { waitUntil: 'networkidle' });
		await expect.poll(async () => (await page_said(logged)).length, { timeout: 15_000 }).toBe(1);
		const on_b = asked.n;
		await page.locator('[data-to-b2]').click();
		await page.waitForSelector('#nav-b2-heading', { timeout: 15_000 });
		await expect.poll(async () => (await page_said(logged)).length, { timeout: 15_000 }).toBe(2);
		await page.waitForTimeout(1_500);
		const lines = await page_said(logged);
		check('said once on each page', lines.length === 2, lines.join('\n'));
		check('b asked for the class', on_b > 0, JSON.stringify({ on_b }));
		check(
			'b2 asked for nothing more: the tab gave it up',
			asked.n === on_b,
			JSON.stringify({ on_b, after_b2: asked.n })
		);
		check(
			'each as a failure with an answer',
			lines.every((t) => t.includes('failure=failed')),
			lines.join('\n')
		);
		check(
			'nothing uncaught: a region that reads the value is taken down by its own boundary',
			thrown.length === 0,
			thrown.join('\n')
		);
	});

	test('a navigation while offline waits for the network to load the class, never giving it up, then reads it', async ({
		page,
		context
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const hold = { on: true };
		await class_downloads(page, () => hold.on);
		await page.goto('/lazy-retry-class-nav', { waitUntil: 'networkidle' });
		check('the island hydrated', await stamp_hydrated(page, 'kept'));
		const prefetched = page.waitForResponse((r) => r.url().endsWith('/lazy-retry-class-nav/b'));
		await page.locator('[data-to-b]').hover();
		await prefetched;
		await context.setOffline(true);
		await page.locator('[data-to-b]').click();
		await page.waitForTimeout(2_500);
		check('nothing said while offline', (await said(logged)).length === 0, logged.join('\n'));
		hold.on = false;
		await context.setOffline(false);
		await page.waitForSelector('#nav-b-heading', { timeout: 15_000 });
		const button = page.locator('[data-stamp-counter="kept"] button');
		await button.click();
		await expect(button).toContainText('retry-stamp:nav', { timeout: 10_000 });
		check('nothing said', (await said(logged)).length === 0, logged.join('\n'));
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});
});

// THE ROUTER'S NAVIGATION (#238): its heavy half loads on the first prefetch, click or refresh
// (runtime/router.ts). A failed load must not be kept: a click it failed for falls back to a full
// load, as always, but every later click, `invalidateAll` and `preloadData` loads it afresh. A
// prefetch it failed for warms nothing, quietly.
test.describe('the navigation chunk that fails once is loaded again (#238)', () => {
	type Handle = { invalidateAll(): Promise<void> };
	const invalidate_all = (page: Page) =>
		page.evaluate(() =>
			(globalThis as unknown as Record<symbol, Handle>)[Symbol.for('ogygia.nav')]
				.invalidateAll()
				.then(
					() => 'ok',
					(e: unknown) => `failed: ${String(e)}`
				)
		);

	const open = async (page: Page) => {
		await page.goto('/router-links', { waitUntil: 'networkidle' });
		await page.waitForFunction(() => Symbol.for('ogygia.nav') in globalThis);
	};

	test('dropped until a refresh fails: the next invalidateAll loads it and refreshes', async ({
		page
	}) => {
		const thrown = errors(page);
		const seen = await drop(page, 'navigation', 2);
		await open(page);
		const first = await invalidate_all(page);
		check('the first refresh failed (its chunk dropped)', first !== 'ok', first);
		const second = await invalidate_all(page);
		check('the next refresh loaded the chunk and refreshed', second === 'ok', second);
		check(
			'dropped twice, then served',
			seen.dropped === 2 && seen.served >= 1,
			JSON.stringify(seen)
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	test('dropped until a refresh fails: the next click is still a router navigation', async ({
		page
	}) => {
		const thrown = errors(page);
		const seen = await drop(page, 'navigation', 2);
		await open(page);
		await invalidate_all(page);
		await page.evaluate(() => ((window as unknown as { __same_doc: boolean }).__same_doc = true));
		await page.locator('[data-plain]').click();
		await page.waitForSelector('#about-heading', { timeout: 10_000 });
		const same_doc = await page.evaluate(
			() => (window as unknown as { __same_doc?: boolean }).__same_doc === true
		);
		check('the click swapped the page in place (no full load)', same_doc);
		check(
			'dropped twice, then served',
			seen.dropped === 2 && seen.served >= 1,
			JSON.stringify(seen)
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});

	// A hover prefetch is a guess: when the navigation code cannot load, it warms nothing and says
	// nothing (it once left an uncaught rejection), and the click after it still navigates.
	test('dropped while a hover prefetches: nothing uncaught, and the click navigates', async ({
		page
	}) => {
		const thrown = errors(page);
		const seen = await drop(page, 'navigation', 2);
		await open(page);
		await page.locator('[data-plain]').hover();
		await expect.poll(() => seen.dropped).toBe(2);
		// (an unhandled rejection reaches the page's error event a moment after it settles)
		await page.waitForTimeout(300);
		check('the failed prefetch left no uncaught error', thrown.length === 0, thrown.join('\n'));
		await page.evaluate(() => ((window as unknown as { __same_doc: boolean }).__same_doc = true));
		await page.locator('[data-plain]').click();
		await page.waitForSelector('#about-heading', { timeout: 10_000 });
		const same_doc = await page.evaluate(
			() => (window as unknown as { __same_doc?: boolean }).__same_doc === true
		);
		check('the click swapped the page in place (no full load)', same_doc);
		check('then served', seen.served >= 1, JSON.stringify(seen));
	});
});

/** The file an island's region loads (its `src`), read off the page's server HTML. */
async function island_file(page: Page, path: string, wake: string): Promise<string> {
	const html = await (await page.request.get(path)).text();
	const src = new RegExp(`<ogygia-region [^>]*wake="${wake}"[^>]*\\ssrc="([^"]+)"`).exec(html)?.[1];
	if (!src) throw new Error(`no ${wake} region with a src on ${path}`);
	return src.slice(src.lastIndexOf('/'));
}

/** Every request for a `.js` file the page makes: its file name and its retry mark. */
function js_requests(page: Page): string[] {
	const out: string[] = [];
	page.on('request', (r) => {
		const u = new URL(r.url());
		if (u.pathname.endsWith('.js') && r.method() === 'GET')
			out.push(u.pathname.slice(u.pathname.lastIndexOf('/') + 1) + u.search);
	});
	return out;
}

// AN ISLAND'S OWN FILE (#261): the lazy runtime chunks above are asked for again under a fresh URL,
// and an island's own entry file must be too. It went through a plain import(): one dropped
// download, and the island never woke for the rest of the tab (the browser keeps the failed URL).
test.describe('an island’s own file that fails once is loaded again (#261)', () => {
	test('dropped once: the island wakes on the retry, and so does the next island of that file', async ({
		page
	}) => {
		const thrown = errors(page);
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const file = await island_file(page, '/lazy-retry', 'visible');
		const seen = await drop(page, { file }, 1);
		await page.goto('/lazy-retry');
		check('the near island hydrated', await hydrated(page, 'near', 8000));
		check('it counts', await counts(page, 'near'));
		await page.locator('[data-dated-counter="far"]').scrollIntoViewIfNeeded();
		check('the far island (same file) hydrated', await hydrated(page, 'far', 8000));
		check(
			'the island’s file was dropped once, then loaded',
			seen.dropped === 1 && seen.served >= 1,
			JSON.stringify(seen)
		);
		await all_logged(logged);
		check(
			'no island_load_failed',
			!logged.some((t) => t.includes('island_load_failed')),
			logged.join('\n')
		);
		check('no uncaught error', thrown.length === 0, thrown.join('\n'));
	});
});

// A FAILED DEPENDENCY (#262). When a static import of a lazy chunk fails, the browser's error names
// the chunk, not the dependency, and the dependency stays failed in the module map: the chunk under
// a fresh URL fails again the same way, however often it is asked for (the runtime asked `og-retry=1`,
// `2`, … on every later wake, each failing). After one retry that fails although the chunk itself
// came, asking again cannot help: the runtime says once that the page needs a reload, and asks no more.
// And a failed file in the RUNTIME's own static graph (it never runs, so no island wakes) is said too.
/** Svelte's shared chunk dropped once: each chunk that imports it is asked for again once, then the
 *  page says once that it needs a reload (#262). */
async function dropped_shared_chunk(page: Page): Promise<void> {
	const thrown = errors(page);
	const logged: string[] = [];
	page.on('console', (m) => log_error(m, logged));
	const asked = js_requests(page);
	const seen = await drop(page, 'svelte', 1);
	await page.goto('/lazy-retry');
	await expect.poll(() => logged.some((t) => t.includes('island_load_failed'))).toBe(true);
	const retried_at_first_wake = asked.filter((r) => r.includes('og-retry=')).length;
	// later wakes, in the same tab: the far island, then a click on the interaction island
	await page.locator('[data-dated-counter="far"]').scrollIntoViewIfNeeded();
	await page.waitForTimeout(1000);
	await page.locator('[data-i-btn]').click();
	await page.waitForTimeout(1000);
	const retries = asked.filter((r) => r.includes('og-retry='));
	check('Svelte’s chunk was dropped', seen.dropped === 1, JSON.stringify(seen));
	check('the first wake retried its chunks once', retried_at_first_wake > 0, retries.join(', '));
	check(
		'never a second retry of a chunk (og-retry=2)',
		!retries.some((r) => r.includes('og-retry=2')),
		retries.join(', ')
	);
	check(
		'each chunk asked for again once at most',
		new Set(retries.map((r) => r.split('?')[0])).size === retries.length,
		retries.join(', ')
	);
	const reload = (await all_logged(logged)).filter((t) => t.includes('chunk_reload_needed'));
	check('one message says the page needs a reload', reload.length === 1, logged.join('\n'));
	check('no uncaught error', thrown.length === 0, thrown.join('\n'));
}

test.describe('a lazy chunk whose dependency fails says a reload is needed (#262)', () => {
	test('Svelte’s shared chunk dropped: one retry each, then one reload message, nothing more asked', async ({
		page
	}) => {
		await dropped_shared_chunk(page);
	});

	// #450: the page's resource timing buffer holds 250 entries by default, and a large page fills it
	// by the end of its load: nothing later is recorded there. Whether a retry's own file came must
	// not depend on that shared buffer (here: full after the document's own entry).
	test('the same, on a page whose resource timing buffer is full', async ({ page }) => {
		// oxlint-disable-next-line ogygia/downloads-heard -- the case is the page's timeline full: the runtime's own record must not read it
		await page.addInitScript(() => performance.setResourceTimingBufferSize(1));
		await dropped_shared_chunk(page);
	});

	test('a file of the runtime’s own static graph dropped: the page says so', async ({ page }) => {
		const logged: string[] = [];
		page.on('console', (m) => log_error(m, logged));
		const html = await (await page.request.get('/lazy-retry')).text();
		const dep = /<link rel="modulepreload" href="([^"]+)" data-ogygia-runtime-dep>/.exec(html)?.[1];
		check('the runtime has a static dependency to drop', !!dep, html.slice(0, 300));
		const seen = await drop(page, { file: dep!.slice(dep!.lastIndexOf('/')) }, 1);
		await page.goto('/lazy-retry');
		await expect
			.poll(() => logged.some((t) => t.includes('runtime_load_failed')), { timeout: 5000 })
			.toBe(true);
		check('the dependency was dropped', seen.dropped === 1, JSON.stringify(seen));
		check('no island woke', (await page.locator('ogygia-region[data-hydrated]').count()) === 0);
	});
});
