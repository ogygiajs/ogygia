// LONG-TASK BUDGET on the large CMS page shape (`/bench-cms`: 21 islands — a header with a ~300 KB
// props payload, 20 blocks fed by seed references, one `$page` reader over a ~700 KB seed). The
// runtime must never make a long task of its own: hydration is one island per task (the scheduler),
// the seed is parsed once and the sidecars inside those tasks. Measured with the Long Tasks API
// under a 4× CPU throttle (a mid-range phone), from navigation start until every island is live.
// Usage: pnpm exec playwright test long-task-budget
import { test, check } from '@ogygia/tooling/e2e';
import { needs_cdp } from '@ogygia/tooling/e2e/browsers.ts';

/** The budget for any single task after the document is parsed: the Long Tasks threshold. */
const TASK_BUDGET_MS = 50;
/** The islands that wake on load: the header, the reader and 10 blocks. */
const ISLANDS = 12;
/** The console line the page prints when the measured window ends. */
const DONE = '__og_long_tasks ';

// @why Playwright's trace snapshots the whole DOM after each action, one task of up to 20 ms unthrottled on this 700 KB page, counted as the page's own (test: long-task-budget.spec.ts › /bench-cms: 21 islands, seed parsed once, no long task after DOMContentLoaded)
test.use({ trace: 'off' });

test.describe('long-task budget: the large CMS page boots with no task over 50 ms from the runtime', () => {
	test('/bench-cms: 21 islands, seed parsed once, no long task after DOMContentLoaded', async ({
		page
	}) => {
		// (CPU throttling through CDP, and the Long Tasks API: both Chromium's)
		needs_cdp(page);
		// Observe from the very first script: an init script installs the observers before the runtime.
		// @why a Playwright wait in the page (waitForFunction's injected script and its polls) runs as tasks the Long Tasks API counts as the page's own; the page ends the window itself and says so on the console (test: long-task-budget.spec.ts › /bench-cms: 21 islands, seed parsed once, no long task after DOMContentLoaded)
		await page.addInitScript(
			({ islands, done }) => {
				type Task = { start: number; dur: number; scripts: string[] };
				const long: Task[] = [];
				const frames: Array<{ start: number; end: number; scripts: string[] }> = [];
				let dcl = 0;
				const tasks = new PerformanceObserver((list) => {
					for (const e of list.getEntries())
						long.push({ start: e.startTime, dur: e.duration, scripts: [] });
				});
				tasks.observe({ type: 'longtask', buffered: true });
				type Script = PerformanceEntry & {
					invoker: string;
					sourceURL: string;
					sourceFunctionName: string;
				};
				const loaf = new PerformanceObserver((list) => {
					for (const e of list.getEntries() as Array<PerformanceEntry & { scripts: Script[] }>)
						frames.push({
							start: e.startTime,
							end: e.startTime + e.duration,
							scripts: e.scripts.map(
								(x) =>
									`${Math.round(x.duration)}ms ${x.invoker || x.sourceURL || '?'}${x.sourceFunctionName ? ` ${x.sourceFunctionName}` : ''}`
							)
						});
				});
				loaf.observe({ type: 'long-animation-frame', buffered: true });
				document.addEventListener('DOMContentLoaded', () => (dcl = performance.now()));
				const hydrated = () =>
					document.querySelectorAll('ogygia-region[wake="load"][data-hydrated]').length;
				const finish = () => {
					for (const e of tasks.takeRecords())
						long.push({ start: e.startTime, dur: e.duration, scripts: [] });
					tasks.disconnect();
					loaf.disconnect();
					for (const t of long)
						for (const f of frames)
							if (t.start < f.end && f.start < t.start + t.dur) t.scripts.push(...f.scripts);
					console.log(done + JSON.stringify({ long, dcl }));
				};
				const seen = new MutationObserver(() => {
					if (hydrated() < islands) return;
					seen.disconnect();
					requestIdleCallback(finish);
				});
				seen.observe(document, { subtree: true, attributeFilter: ['data-hydrated'] });
			},
			{ islands: ISLANDS, done: DONE }
		);
		const cdp = await page.context().newCDPSession(page);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
		const window_ended = page.waitForEvent('console', {
			predicate: (m) => m.text().startsWith(DONE),
			timeout: 60_000
		});
		await page.goto('/bench-cms', { waitUntil: 'commit' });
		const report = (await window_ended).text().slice(DONE.length);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
		const { long, dcl } = JSON.parse(report) as {
			long: Array<{ start: number; dur: number; scripts: string[] }>;
			dcl: number;
		};
		// Parsing 700 KB of HTML is the browser's task, before DOMContentLoaded; ours start after.
		const ours = long.filter((t) => t.start >= dcl);
		check(
			`no task ≥ ${TASK_BUDGET_MS} ms after DOMContentLoaded (4× CPU throttle)`,
			ours.length === 0,
			ours
				.map(
					(t) =>
						`${Math.round(t.start)}ms +${Math.round(t.dur)}ms (scripts: ${t.scripts.join('; ') || 'none named'})`
				)
				.join(', ')
		);
		check(
			'all 12 load islands hydrated (header, reader, 10 blocks)',
			(await page.locator('ogygia-region[wake="load"][data-hydrated]').count()) === 12
		);
		// The seed was consumed: its text is gone from the DOM (the graph lives in the page store).
		const seed_left = await page.evaluate(
			() =>
				document.querySelector('script[type="application/ogygia-page"]')?.textContent?.length ?? 0
		);
		check('the seed text is blanked after its single parse', seed_left === 0, String(seed_left));
		// The header island (300 KB props outside the seed) is live.
		await page.locator('[data-bench-header] nav button').first().click();
		check(
			'header island interactive after boot',
			(await page.locator('[data-bench-header] ul li').count()) > 0
		);
	});
});
