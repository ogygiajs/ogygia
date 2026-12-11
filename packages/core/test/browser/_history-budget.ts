/**
 * A browser test setup file: every test starts with room in the page's history budget.
 *
 * WebKit throws on more than 100 history writes per 10 s, and Firefox past its own budget. The
 * budget is the page's, shared by every test file that runs on it, so earlier files spent it and a
 * later one threw at random (#2822, test: test/browser/history-budget.test.ts). Each frame on the
 * page counts its writes in one ledger, kept on the page's top window. Before each test the run
 * waits until the last 10 s leave room for one test's share ({@link HISTORY_SHARE}); after it, a
 * test that wrote more than its share fails, since in WebKit it would throw at random. A test that
 * must write more runs only in Chromium (`it_with_history_unthrottled`, _browsers.ts), which has no
 * budget, so there the setup does nothing.
 *
 * @packageDocumentation
 */
import { afterEach, beforeEach } from 'vitest';
import { ENGINE } from './_browsers.ts';

/** The history writes one test may make. */
export const HISTORY_SHARE = 40;

/** The writes the page may make in {@link WINDOW_MS}, kept under WebKit's 100 for writes that land
 *  after the test that started them. */
const PAGE_BUDGET = 90;
/** WebKit's 10 s, and a margin for the clocks. */
const WINDOW_MS = 10_500;
/** The longest wait for room, a whole window, with time to spare. */
const ROOM_WAIT_MS = 2 * WINDOW_MS;

/** The page's ledger: when each history write was made, by any frame on it. */
const LEDGER = Symbol.for('ogygia.test.history-writes');
/** Marks a realm's `History.prototype` as counted. */
const COUNTED = Symbol.for('ogygia.test.history-counted');

type Counted = Window & { [LEDGER]?: number[] };

const top_window = (window.top ?? window) as Counted;
const ledger: number[] = (top_window[LEDGER] ??= []);

/** The real clock and timer, kept before any test fakes them: the ledger is in wall time. */
const real_now = Date.now.bind(Date);
const real_timeout = globalThis.setTimeout.bind(globalThis);

/** Counts every history write made in `win`'s realm in the page's ledger. */
function count_writes(win: Window & typeof globalThis): void {
	const proto = win.History.prototype as History & { [COUNTED]?: true };
	if (proto[COUNTED]) return;
	proto[COUNTED] = true;
	for (const name of ['pushState', 'replaceState'] as const) {
		const real = proto[name];
		proto[name] = function (this: History, ...args: Parameters<History['pushState']>) {
			ledger.push(real_now());
			return real.apply(this, args);
		};
	}
}

/** The writes made in the last {@link WINDOW_MS}. */
function recent(): number {
	const now = real_now();
	while (ledger.length > 0 && now - ledger[0] > WINDOW_MS) ledger.shift();
	return ledger.length;
}

if (ENGINE !== 'chromium') {
	count_writes(window);
	count_writes(top_window as Window & typeof globalThis);

	let before = 0;
	beforeEach(async () => {
		while (recent() + HISTORY_SHARE > PAGE_BUDGET)
			await new Promise((resolve) => real_timeout(resolve, WINDOW_MS - (real_now() - ledger[0])));
		before = ledger.length;
	}, ROOM_WAIT_MS);
	afterEach(() => {
		const wrote = ledger.length - before;
		if (wrote > HISTORY_SHARE)
			throw new Error(
				`this test wrote history ${wrote} times, more than one test's share (${HISTORY_SHARE}): in ${ENGINE} the page's budget runs out at random. Write less, or run it only in Chromium (it_with_history_unthrottled).`
			);
	});
}
