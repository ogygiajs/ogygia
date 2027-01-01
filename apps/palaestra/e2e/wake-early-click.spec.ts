// AN EARLY CLICK ON A SCHEDULED ISLAND (#260; runtime/interaction.ts, core.ts `#catch_early_input`).
// A `visible` island in view at load is server markup until its own schedule wakes it. The runtime's
// capture holds a click that lands on it before then, and replays it ONCE, on the live island, AT
// WAKE; nothing is left queued, so the next click acts once too.
//
// What went wrong: the capture's replay half is a lazy chunk, asked for only when a visitor reaches an
// island. A visitor whose browser already holds the page's code (a second page view) but never
// touched an island before: the island went live at once, the replay half was still on its way over
// a slow network, and the early click did nothing at wake. It came in late, beside the visitor's next
// click, which then looked like one click that acted twice.
//
// Real conditions: Chromium's own CPU throttling and network emulation (CDP: 6x CPU, Slow 4G), a
// browser that has the page's code from a visit before (not the replay half: nobody touched the
// island), and many runs, each in a fresh browser context: a race can pass by chance in one.
// Usage: pnpm exec playwright test wake-early-click
import type { Browser, Page } from '@playwright/test';
import { test, check, expect, while_open, test_fetch } from '@ogygia/tooling/e2e';
import { needs_cdp } from '@ogygia/tooling/e2e/browsers.ts';

const RUNS = 10;

type Seen = { trusted: boolean; live: boolean; held: boolean };

/** Every click on the switch, twice over. `__pressed`: the visitor's own clicks, seen first (window,
 *  capture, before the runtime) and read once their dispatch is over: whether the island was live,
 *  and whether the runtime's capture held it (canceled it, to replay it at wake). `__clicks`: what a
 *  page's own listener on `document` hears, trusted or a replay. A held click is the replay's alone,
 *  so the page hears each click once (#922). */
function watch_clicks(): void {
	const pressed: Seen[] = [];
	const seen: Seen[] = [];
	const w = window as unknown as { __pressed: Seen[]; __clicks: Seen[] };
	w.__pressed = pressed;
	w.__clicks = seen;
	const of = (e: Event): Seen | null => {
		const t = e.target as Element | null;
		if (!t?.closest?.('[data-wake-switch]')) return null;
		return {
			trusted: e.isTrusted,
			live: !!t.closest('ogygia-region[data-hydrated]'),
			held: e.defaultPrevented
		};
	};
	window.addEventListener(
		'click',
		(e) => {
			const s = of(e);
			if (s?.trusted) setTimeout(() => pressed.push({ ...s, held: e.defaultPrevented }));
		},
		{ capture: true }
	);
	document.addEventListener('click', (e) => {
		const s = of(e);
		if (s) seen.push(s);
	});
}

/** A slow phone: 6x CPU slowdown, DevTools' Slow 4G. */
async function slow_phone(page: Page): Promise<void> {
	needs_cdp(page);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
	await cdp.send('Network.enable');
	await cdp.send('Network.emulateNetworkConditions', {
		offline: false,
		latency: 562.5,
		downloadThroughput: (1.6 * 1024 * 1024 * 0.9) / 8,
		uploadThroughput: (750 * 1024 * 0.9) / 8
	});
}

const clicks = (page: Page) =>
	page.evaluate(() => (window as unknown as { __clicks: Seen[] }).__clicks.slice());
/** The visitor's first click, once its dispatch is over. */
const first_press = (page: Page) =>
	page
		.waitForFunction(() => (window as unknown as { __pressed: Seen[] }).__pressed[0], null, {
			timeout: 30_000
		})
		.then((h) => h.jsonValue() as Promise<Seen>);
const flips = async (page: Page) =>
	Number(await page.locator('[data-wake-switch]').getAttribute('data-flips'));
const live = (page: Page) =>
	page.locator('ogygia-region[data-hydrated]').waitFor({ timeout: 30_000 });

/** A browser that visited the page before (its code is cached) without touching the island, now on
 *  a slow phone. Returns the page and where the switch sits. */
async function returning_visitor(browser: Browser, base: string) {
	const context = await browser.newContext({ baseURL: base });
	const page = await context.newPage();
	await page.addInitScript(watch_clicks);
	await page.goto('/wake-switch', { waitUntil: 'networkidle' });
	await live(page);
	const box = (await page.locator('[data-wake-switch]').boundingBox())!;
	await slow_phone(page);
	return { context, page, x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.describe('an early click on a visible island acts once, at wake (#260)', () => {
	test.setTimeout(RUNS * 30_000);

	test(`an early click acts at wake, and the next click acts once (${RUNS} runs, 6x CPU, Slow 4G)`, async ({
		browser
	}, testInfo) => {
		const base = String(testInfo.project.use.baseURL);
		const runs: string[] = [];
		let held = 0;
		for (let i = 0; i < RUNS; i++) {
			const { context, page, x, y } = await returning_visitor(browser, base);
			await page.goto('/wake-switch', { waitUntil: 'commit' });
			// the visitor clicks once the page's runtime is up, while the island is still server markup
			await page.waitForFunction(() => !!customElements.get('ogygia-region'), null, {
				polling: 1
			});
			await page.mouse.click(x, y);
			const first = await first_press(page);
			const was_held = !!first?.held && !first.live;
			if (was_held) held++;
			await live(page);
			// at wake: the replay is a frame after the island is live
			await page.waitForTimeout(300);
			const at_wake = await flips(page);
			// the visitor's next click, on the live switch
			await page.mouse.click(x, y);
			await page.waitForTimeout(2000);
			const after = await flips(page);
			const seen = await clicks(page);
			runs.push(
				`run ${i}: early click ${was_held ? 'held' : 'not held'}; flips at wake ${at_wake}, after the next click ${after}; clicks at document ${seen.map((c) => (c.trusted ? 'T' : 'r') + (c.live ? 'L' : '-')).join(' ')}`
			);
			await context.close();
		}
		const report = runs.join('\n');
		check(
			'the early click landed before the island was live and was held, in most runs',
			held >= RUNS * 0.8,
			`${held}/${RUNS}\n${report}`
		);
		const of_held = runs.filter((r) => r.includes('early click held'));
		check(
			'every held early click acted once, at wake',
			of_held.every((r) => r.includes('flips at wake 1,')),
			report
		);
		check(
			'every next click acted once',
			of_held.every((r) => r.includes('after the next click 2;')),
			report
		);
		// at `document` (a page's own listener): the held click's replay on the live island (rL), then
		// the next click (TL), each once; the held click itself is the replay's alone (#922)
		check(
			'the page heard each click once: the replay before the next click, and nothing after it',
			of_held.every((r) => r.endsWith('clicks at document rL TL')),
			report
		);
	});

	// The control: no early click — the switch wakes on its own, and one click acts once.
	test(`no early click: one click acts once (${RUNS} runs)`, async ({ browser }, testInfo) => {
		const base = String(testInfo.project.use.baseURL);
		const runs: number[] = [];
		for (let i = 0; i < RUNS; i++) {
			const { context, page, x, y } = await returning_visitor(browser, base);
			await page.goto('/wake-switch', { waitUntil: 'commit' });
			await live(page);
			await page.mouse.click(x, y);
			await page.waitForTimeout(2000);
			runs.push(await flips(page));
			await context.close();
		}
		check(
			'every run flipped once',
			runs.every((n) => n === 1),
			runs.join(',')
		);
	});
});

test('an early click acts before the next click, even when the replay half comes in after the island could go live', async ({
	page
}) => {
	const REPLAY = 'as after_wake';
	const SWITCH = 'data-wake-switch';
	let early_sent!: () => void;
	const early = new Promise<void>((r) => (early_sent = r));
	let replay_go!: () => void;
	const replay_released = new Promise<void>((r) => (replay_go = r));
	let replay_held = false;
	await page.addInitScript(watch_clicks);
	await page.route(
		(url) => url.pathname.endsWith('.js'),
		while_open(async (route) => {
			const response = await test_fetch(route);
			const body = await response.text();
			if (body.includes(REPLAY)) {
				replay_held = true;
				await replay_released;
			} else if (body.includes(SWITCH)) await early;
			return route.fulfill({ response, body });
		})
	);
	await page.goto('/wake-switch', { waitUntil: 'domcontentloaded' });
	await page.waitForFunction(() => !!customElements.get('ogygia-region'));
	await expect(page.locator('ogygia-region[data-hydrated]')).toHaveCount(0);
	const sw = page.locator('[data-wake-switch]');
	const box = (await sw.boundingBox())!;
	const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
	await page.mouse.click(x, y);
	const first = await first_press(page);
	expect(first, 'the early click was held, before the island was live').toEqual({
		trusted: true,
		live: false,
		held: true
	});
	early_sent();
	const went_live = await page
		.locator('ogygia-region[data-hydrated]')
		.waitFor({ timeout: 3000 })
		.then(
			() => true,
			() => false
		);
	if (went_live) await page.mouse.click(x, y);
	expect(replay_held, 'the replay half was held back').toBe(true);
	replay_go();
	if (!went_live) {
		await live(page);
		await expect.poll(() => flips(page)).toBe(1);
		await page.mouse.click(x, y);
	}
	await expect.poll(() => flips(page)).toBe(2);
	await page.waitForTimeout(1000);
	const heard = (await clicks(page)).map((c) => (c.trusted ? 'T' : 'r') + (c.live ? 'L' : '-'));
	expect(heard, 'the early click acted first, on the live island, then the next click').toEqual([
		'rL',
		'TL'
	]);
	expect(await flips(page), 'each click acted once').toBe(2);
});
