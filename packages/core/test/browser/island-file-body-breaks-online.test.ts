// An island's file whose body breaks after the tab is back online (#3179). Going offline aborts no
// request in flight: the socket that held the file stalls, and errors seconds later, once `online`
// has fired. The head came first (a 200), so the runtime read the failure as the server's answer,
// gave up, and the island stayed server HTML until a reload (#891 and #1923 promise it wakes).
//
// The body breaks for real: the test server (`broken_bodies` in vitest.config.ts) sends the head
// and part of the body, holds the socket, and destroys it on `break_body`. Playwright's
// `setOffline` would fail the load at once in Chromium, which hides this path. The entry is an
// absolute URL: Vite's dev client adds `?import` to a root-relative one, and the timing entry the
// runtime reads would then name another URL than the one it asked for (a build adds nothing).
// WebKit passes on the old code too: it gives the cut download no timing entry, so the runtime
// heard no response and asked again; the bug was Chromium's and Firefox's (a 200 entry).
import { afterEach, beforeEach, expect, inject, test, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { observe } from '@ogygia/machine';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		broken_body_held(name: string): Promise<boolean>;
		break_body(name: string): Promise<void>;
	}
}

const HYDRATED = 'ogygia-region[data-hydrated]';
/** The dev runtime's guard against reloading a tab twice in a row (runtime/stale-deps.ts). */
const DEV_RELOADED_AT = 'ogygia:dev:dep-reload';

let online = true;
/** The test's file whose first download is held, broken after the test if it died first. */
let held: string | null = null;
let moves: string[] = [];
let stop = (): void => {};
beforeEach(() => {
	document.body.innerHTML = '';
	sessionStorage.setItem(DEV_RELOADED_AT, String(Date.now()));
	online = true;
	Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
	moves = [];
	stop = observe((name, from, to) => {
		if (name === 'wake' && to) moves.push(`${from.kind} -> ${to.kind}`);
	});
});
afterEach(async () => {
	if (held !== null) await commands.break_body(held);
	held = null;
	stop();
	vi.restoreAllMocks();
	delete (navigator as unknown as Record<string, unknown>).onLine;
	document.body.innerHTML = '';
});

/** Boots the Counter island with `entry` (and `src`), and breaks its first download's body after
 *  an outage the tab is back from: what each test then sees is the wake's verdict. */
async function body_breaks_after_outage(name: string, entry: string, src?: string): Promise<void> {
	held = name;
	document.body.innerHTML = from_b64(inject('counter_ssr_b64'));
	const el = document.querySelector('ogygia-region')!;
	el.setAttribute('entry', entry);
	if (src) el.setAttribute('src', src);
	bootDev();
	await expect
		.poll(() => commands.broken_body_held(name), {
			timeout: 10_000,
			message: 'the file’s head and part of its body came'
		})
		.toBe(true);
	online = false;
	window.dispatchEvent(new Event('offline'));
	await new Promise((r) => setTimeout(r, 500));
	online = true;
	window.dispatchEvent(new Event('online'));
	await commands.break_body(name);
}

async function wakes(said: string[]): Promise<void> {
	await expect
		.poll(() => document.querySelector(HYDRATED) !== null, {
			timeout: 10_000,
			message: 'the island woke once its broken download was asked for again'
		})
		.toBe(true);
	expect(moves).not.toContain('waking -> failed');
	expect(
		said.filter((s) => s.includes('island_failed') || s.includes('island_load_failed'))
	).toEqual([]);
}

function errors_said(): string[] {
	const said: string[] = [];
	vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
		said.push(a.map(String).join(' '));
	});
	return said;
}

const fresh_name = (): string => `b${Math.random().toString(36).slice(2)}`;

test('an island whose file breaks mid-body after the tab is back online still wakes', async () => {
	const said = errors_said();
	const name = fresh_name();
	await body_breaks_after_outage(name, `${location.origin}/@broken-body/${name}.js`);
	await wakes(said);
}, 30_000);

test('an island of a build whose file breaks mid-body after the tab is back online still wakes, though the current build still names that file', async () => {
	const said = errors_said();
	const name = fresh_name();
	await body_breaks_after_outage(
		name,
		`${location.origin}/@broken-body/ogygia/og-region.${name}.js`,
		`${location.origin}/@broken-body/immutable/og-region.${name}.B0dy.js`
	);
	await wakes(said);
}, 30_000);
