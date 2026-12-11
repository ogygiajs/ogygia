// THE ROUTER'S HISTORY behaves as a plain site's (runtime/router.ts, the history model). The router
// keeps one record of the visitor's entries, each with its address and scroll, and reads the rest
// from it: the address bar, the page on screen, the scroll a Back or Forward puts back.
//
//   - #270 Forward after Back lands where the page was left, not at the top: a page left by a Back
//     or Forward keeps its scroll too, not only one left by a click.
//   - #282 Back or Forward between two app-managed fragments (a hash no element has) keeps the
//     scroll the browser restored. (The browser restores it after `popstate`, so the router's old
//     jump to the top there was undone at once: this guards the history model, it failed on no
//     code.)
//   - #277 The `hashchange` the router fires for an app-managed fragment has the address before the
//     click as its `oldURL`.
//
// Against the built palaestra (/router-history, /router-history/b, /router-history/fragments).
// Usage: pnpm exec playwright test router-history
import type { Page } from '@playwright/test';
import { test, check, expect, stamp_document, document_stamp } from '@ogygia/tooling/e2e';

async function open(page: Page, path: string) {
	await page.goto(path, { waitUntil: 'networkidle' });
	await page.waitForSelector('meta[name="ogygia-router"]', { state: 'attached' });
}

const scroll_y = (page: Page) => page.evaluate(() => Math.round(scrollY));

async function scroll_to(page: Page, y: number) {
	await page.evaluate((y) => window.scrollTo(0, y), y);
	await expect.poll(() => scroll_y(page)).toBe(y);
	// (past the frame the browser hears the scroll in)
	await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
}

test.describe('the router’s history behaves as a plain site’s', () => {
	test('#270 Forward after Back lands where the page was left', async ({ page }) => {
		await open(page, '/router-history');
		const doc = await stamp_document(page);
		await page.locator('[data-to-b]').click();
		await expect(page.locator('[data-history-b]')).toBeVisible();
		await scroll_to(page, 2000);
		await page.goBack();
		await expect(page.locator('[data-history-a]')).toBeVisible();
		await page.goForward();
		await expect(page.locator('[data-history-b]')).toBeVisible();
		await expect.poll(() => scroll_y(page), { timeout: 3_000 }).toBe(2000);
		check('every step was the router’s (one document)', (await document_stamp(page)) === doc);
	});

	test('#270 Back after Back and Forward still lands where each page was left', async ({
		page
	}) => {
		await open(page, '/router-history');
		await page.locator('[data-to-b]').click();
		await expect(page.locator('[data-history-b]')).toBeVisible();
		await scroll_to(page, 1500);
		await page.goBack();
		await expect(page.locator('[data-history-a]')).toBeVisible();
		await page.goForward();
		await expect(page.locator('[data-history-b]')).toBeVisible();
		await expect.poll(() => scroll_y(page), { timeout: 3_000 }).toBe(1500);
		await scroll_to(page, 2500);
		await page.goBack();
		await expect(page.locator('[data-history-a]')).toBeVisible();
		await page.goForward();
		await expect(page.locator('[data-history-b]')).toBeVisible();
		await expect.poll(() => scroll_y(page), { timeout: 3_000 }).toBe(2500);
	});

	// #452: the scroll was put back at once, before a region above it had its height: it landed
	// short by that height (1200 → 1091 with a 109 px header in Chromium and Firefox).
	for (const step of ['Back', 'Forward'] as const) {
		test(`#452 ${step} lands exactly where the page was left when a region above it is sized late`, async ({
			page
		}) => {
			const late_live = () =>
				page.locator('ogygia-region[data-hydrated]:has([data-late-top])').waitFor();
			if (step === 'Back') {
				// left by a click: Back returns to it
				await open(page, '/router-history/late');
				await late_live();
				await scroll_to(page, 1200);
				await page.evaluate(() =>
					(document.querySelector('[data-late-to-a]') as HTMLElement).click()
				);
				await expect(page.locator('[data-history-a]')).toBeVisible();
				await page.goBack();
			} else {
				// left by a Back: Forward returns to it
				await open(page, '/router-history');
				await page.locator('[data-to-late]').click();
				await late_live();
				await scroll_to(page, 1200);
				await page.goBack();
				await expect(page.locator('[data-history-a]')).toBeVisible();
				await page.goForward();
			}
			await expect(page.locator('[data-history-late]')).toBeVisible();
			await late_live();
			// (past the frames its height lands in)
			await page.evaluate(
				() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 300)))
			);
			expect(await scroll_y(page)).toBe(1200);
		});
	}

	test('#452 Back lands exactly where the page was left when the page is too short to reach it at the swap', async ({
		page
	}) => {
		const tall_live = () =>
			page.locator('ogygia-region[data-hydrated]:has([data-late-tall])').waitFor();
		await open(page, '/router-history/late-tall');
		await tall_live();
		await scroll_to(page, 1200);
		await page.evaluate(() =>
			(document.querySelector('[data-late-tall-to-a]') as HTMLElement).click()
		);
		await expect(page.locator('[data-history-a]')).toBeVisible();
		// (the put-back is clamped to the short page: that clamp must not end the hold)
		await page.goBack();
		await expect(page.locator('[data-history-late-tall]')).toBeVisible();
		await tall_live();
		await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 300))));
		expect(await scroll_y(page)).toBe(1200);
	});

	test('#282 Back between two app-managed fragments keeps the scroll', async ({ page }) => {
		await open(page, '/router-history/fragments');
		await scroll_to(page, 600);
		await page.evaluate(() => (document.querySelector('[data-row-1]') as HTMLElement).click());
		await expect.poll(() => new URL(page.url()).hash).toBe('#row-1');
		await scroll_to(page, 1200);
		// (from script: a pointer would scroll the link into view first)
		await page.evaluate(() => (document.querySelector('[data-row-2]') as HTMLElement).click());
		await expect.poll(() => new URL(page.url()).hash).toBe('#row-2');
		check('the click kept the scroll', (await scroll_y(page)) === 1200, `${await scroll_y(page)}`);
		await page.goBack();
		await expect.poll(() => new URL(page.url()).hash).toBe('#row-1');
		// (past the frames a jump would take)
		await page.waitForTimeout(300);
		const y = await scroll_y(page);
		check('Back kept the page where it was, not at the top', y === 1200, `scrollY ${y}`);
	});

	test('#277 the router’s hashchange has the address before the click as its oldURL', async ({
		page
	}) => {
		await open(page, '/router-history/fragments');
		await page.evaluate(() => {
			(window as { __changes?: Array<[string, string]> }).__changes = [];
			addEventListener('hashchange', (e) =>
				(window as unknown as { __changes: Array<[string, string]> }).__changes.push([
					e.oldURL,
					e.newURL
				])
			);
		});
		const before = page.url();
		await page.locator('[data-row-1]').click();
		await expect.poll(() => new URL(page.url()).hash).toBe('#row-1');
		const changes = await page.evaluate(
			() => (window as unknown as { __changes: Array<[string, string]> }).__changes
		);
		check('one hashchange', changes.length === 1, JSON.stringify(changes));
		check(
			'its oldURL is the address before the click',
			changes[0]?.[0] === before,
			changes[0]?.[0]
		);
		check('its newURL is the fragment', changes[0]?.[1] === page.url(), changes[0]?.[1]);
	});

	test('#2018 a Back taken before the router starts shows the page the address names', async ({
		page
	}) => {
		// (the reloaded page's runtime is held: the Back comes while its scripts still load. A routed
		// page skips the HTTP cache, so the runtime is asked for again on the reload)
		let release = () => {};
		let held: Promise<void> | null = null;
		const runtime_asked: string[] = [];
		await page.route(/\/og-runtime[^/]*\.js(?:\?|$)/, async (route) => {
			if (held) {
				runtime_asked.push(route.request().url());
				await held;
			}
			await route.continue();
		});
		await open(page, '/router-history');
		await page.locator('[data-to-b]').click();
		await expect(page.locator('[data-history-b]')).toBeVisible();
		held = new Promise<void>((r) => (release = r));
		await page.reload({ waitUntil: 'commit' });
		await page.locator('[data-history-b]').waitFor({ state: 'attached' });
		await page.goBack({ waitUntil: 'commit' });
		await expect.poll(() => new URL(page.url()).pathname).toBe('/router-history');
		check('the reloaded page’s runtime was held', runtime_asked.length > 0);
		release();
		await expect(page.locator('[data-to-b]')).toBeVisible({ timeout: 15_000 });
		await expect(page.locator('[data-history-b]')).toHaveCount(0);
	});

	test('#2393 Forward onto an entry the app pushed with its own state shows the page it names', async ({
		page
	}) => {
		await open(page, '/router-history');
		const doc = await stamp_document(page);
		await page.evaluate(() => history.pushState({ app: 'pushed' }, '', '/router-history/b'));
		await page.goBack();
		await expect.poll(() => new URL(page.url()).pathname).toBe('/router-history');
		await expect(page.locator('[data-history-a]')).toBeVisible();
		await page.goForward();
		await expect.poll(() => new URL(page.url()).pathname).toBe('/router-history/b');
		await expect(page.locator('[data-history-b]')).toBeVisible();
		await expect(page.locator('[data-history-a]')).toHaveCount(0);
		check('every step was the router’s (one document)', (await document_stamp(page)) === doc);
	});

	test('#2393 Back and Forward onto an entry whose state the app replaced show the page it names', async ({
		page
	}) => {
		await open(page, '/router-history');
		const doc = await stamp_document(page);
		await page.locator('[data-to-b]').click();
		await expect(page.locator('[data-history-b]')).toBeVisible();
		await page.evaluate(() => history.replaceState({ app: 'mine' }, ''));
		await page.goBack();
		await expect(page.locator('[data-history-a]')).toBeVisible();
		await expect(page.locator('[data-history-b]')).toHaveCount(0);
		await page.goForward();
		await expect(page.locator('[data-history-b]')).toBeVisible();
		await expect(page.locator('[data-history-a]')).toHaveCount(0);
		await page.evaluate(() => history.replaceState({ app: 'mine again' }, ''));
		await page.goBack();
		await page.evaluate(() => history.replaceState({ app: 'on a' }, ''));
		await page.goForward();
		await expect.poll(() => new URL(page.url()).pathname).toBe('/router-history/b');
		await expect(page.locator('[data-history-b]')).toBeVisible();
		await expect(page.locator('[data-history-a]')).toHaveCount(0);
		await page.goBack();
		await expect.poll(() => new URL(page.url()).pathname).toBe('/router-history');
		await expect(page.locator('[data-history-a]')).toBeVisible();
		await expect(page.locator('[data-history-b]')).toHaveCount(0);
		check('every step was the router’s (one document)', (await document_stamp(page)) === doc);
	});
});

test.describe('#2807 a guard that cancels a Back or Forward steps the browser back to the page, and is not asked about that step', () => {
	const A = '/router-history/guard';
	const B = '/router-history/guard/b';
	const path = (page: Page) => new URL(page.url()).pathname;
	const asked = (page: Page) =>
		page.evaluate(() => (window as unknown as { __pop_asked?: number }).__pop_asked ?? 0);
	const guard = (page: Page, cancel: boolean) =>
		page.evaluate((cancel) => {
			(window as unknown as { __pop_guard?: string }).__pop_guard = cancel ? 'cancel' : undefined;
		}, cancel);
	/** Past the frames a step back would take to land. */
	const settle = (page: Page) =>
		page.evaluate(
			() =>
				new Promise((r) =>
					requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300)))
				)
		);

	/** The page's guard is live (its region woke). */
	const guarded = (page: Page) =>
		page
			.locator('ogygia-region[data-hydrated]:has([data-pop-guard])')
			.waitFor({ state: 'attached' });

	async function on_b(page: Page) {
		await open(page, A);
		await guarded(page);
		await page.locator('[data-to-guard-b]').click();
		await expect(page.locator('[data-guard-b]')).toBeVisible();
		await expect.poll(() => path(page)).toBe(B);
		await guarded(page);
	}

	test('a cancelled Back keeps page B at B’s address, and the next Back goes to A', async ({
		page
	}) => {
		await on_b(page);
		const doc = await stamp_document(page);
		await guard(page, true);
		await page.goBack({ waitUntil: 'commit' });
		await expect.poll(() => asked(page)).toBe(1);
		await expect.poll(() => path(page)).toBe(B);
		await settle(page);
		check('the address is still B’s', path(page) === B, path(page));
		await expect(page.locator('[data-guard-b]')).toBeVisible();
		check(
			'the step back asked the guard nothing',
			(await asked(page)) === 1,
			`${await asked(page)}`
		);
		await guard(page, false);
		await page.goBack({ waitUntil: 'commit' });
		await expect.poll(() => path(page)).toBe(A);
		await expect(page.locator('[data-guard-a]')).toBeVisible();
		await expect(page.locator('[data-guard-b]')).toHaveCount(0);
		check('every step was the router’s (one document)', (await document_stamp(page)) === doc);
	});

	test('a cancelled Forward keeps page A at A’s address, and the next Forward goes to B', async ({
		page
	}) => {
		await on_b(page);
		const doc = await stamp_document(page);
		await page.goBack({ waitUntil: 'commit' });
		await expect(page.locator('[data-guard-a]')).toBeVisible();
		await expect.poll(() => path(page)).toBe(A);
		await guarded(page);
		await guard(page, true);
		await page.goForward({ waitUntil: 'commit' });
		await expect.poll(() => asked(page)).toBe(2);
		await expect.poll(() => path(page)).toBe(A);
		await settle(page);
		check('the address is still A’s', path(page) === A, path(page));
		await expect(page.locator('[data-guard-a]')).toBeVisible();
		check(
			'the step back asked the guard nothing',
			(await asked(page)) === 2,
			`${await asked(page)}`
		);
		await guard(page, false);
		await page.goForward({ waitUntil: 'commit' });
		await expect.poll(() => path(page)).toBe(B);
		await expect(page.locator('[data-guard-b]')).toBeVisible();
		await expect(page.locator('[data-guard-a]')).toHaveCount(0);
		check('every step was the router’s (one document)', (await document_stamp(page)) === doc);
	});

	test('a cancelled Back steps back once onto B after the app wrote its own state on B’s entry, and never loops', async ({
		page
	}) => {
		await on_b(page);
		const doc = await stamp_document(page);
		await page.evaluate(() =>
			history.replaceState({ app: 'own' }, '', `${location.pathname}?from=mail`)
		);
		await guard(page, true);
		await page.goBack({ waitUntil: 'commit' });
		await expect.poll(() => asked(page)).toBe(1);
		await expect.poll(() => path(page)).toBe(B);
		await settle(page);
		check('the guard was asked once', (await asked(page)) === 1, `${await asked(page)}`);
		check(
			'the address is B’s, as the app wrote it',
			new URL(page.url()).search === '?from=mail',
			page.url()
		);
		await expect(page.locator('[data-guard-b]')).toBeVisible();
		check('every step was the router’s (one document)', (await document_stamp(page)) === doc);
	});

	for (const read of [false, true])
		test(`after the app writes over B’s entry${read ? ', with the router reading its place between' : ''}, every cancelled Back and Forward steps back to B`, async ({
			page
		}) => {
			await on_b(page);
			const doc = await stamp_document(page);
			await page.locator('[data-to-guard-a]').click();
			await expect(page.locator('[data-guard-a]')).toBeVisible();
			await expect.poll(() => path(page)).toBe(A);
			await guarded(page);
			await page.goBack({ waitUntil: 'commit' });
			await expect(page.locator('[data-guard-b]')).toBeVisible();
			await expect.poll(() => path(page)).toBe(B);
			await guarded(page);
			await page.evaluate(() =>
				history.replaceState({ app: 'own' }, '', `${location.pathname}?from=mail`)
			);
			await guard(page, true);
			let asks = await asked(page);
			for (const step of ['back', 'back', 'forward', 'forward', 'back'] as const) {
				if (read)
					await page.evaluate(() =>
						(globalThis as { __ogygia_rules?: () => unknown }).__ogygia_rules?.()
					);
				await (step === 'back'
					? page.goBack({ waitUntil: 'commit' })
					: page.goForward({ waitUntil: 'commit' }));
				asks++;
				await expect.poll(() => asked(page)).toBe(asks);
				await settle(page);
				check(
					`after a cancelled ${step}, the address is B’s, as the app wrote it`,
					path(page) === B && new URL(page.url()).search === '?from=mail',
					page.url()
				);
				await expect(page.locator('[data-guard-b]')).toBeVisible();
			}
			check(
				'the guard was asked once a step',
				(await asked(page)) === asks,
				`${await asked(page)}`
			);
			check('every step was the router’s (one document)', (await document_stamp(page)) === doc);
		});

	test('a guard that lets Back and Forward through changes nothing', async ({ page }) => {
		await on_b(page);
		const doc = await stamp_document(page);
		await page.goBack({ waitUntil: 'commit' });
		await expect.poll(() => path(page)).toBe(A);
		await expect(page.locator('[data-guard-a]')).toBeVisible();
		await guarded(page);
		await page.goForward({ waitUntil: 'commit' });
		await expect.poll(() => path(page)).toBe(B);
		await expect(page.locator('[data-guard-b]')).toBeVisible();
		await settle(page);
		check('the guard was asked once a step', (await asked(page)) === 2, `${await asked(page)}`);
		check('every step was the router’s (one document)', (await document_stamp(page)) === doc);
	});
});
