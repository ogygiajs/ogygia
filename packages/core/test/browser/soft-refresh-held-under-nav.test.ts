import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';

const real_fetch = window.fetch;
const home = location.href;
const A = '/soft-held-a';
const B = '/soft-held-b';

const ours = (who: string) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"><title>${who}</title></head><body><main data-page="${who}">${who}</main></body></html>`;
const KIT_PAGE =
	'<!doctype html><html><head><meta name="ogygia-csr" content="true"><title>kit</title></head><body>k</body></html>';
const html = (body: string) =>
	new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });

type Held = {
	path: string;
	signal?: AbortSignal;
	answer: (res: Response) => void;
	fail: () => void;
};
let held: Held[] = [];
let routers: SpaRouter[] = [];

/** The fetch of `path` the code has out (a refresh's cache bump asks a navigation's page again). */
async function asked(path: string): Promise<Held> {
	const out = () => held.findLast((h) => h.path === path && h.signal?.aborted !== true);
	await expect.poll(() => out() !== undefined).toBe(true);
	const h = out()!;
	held.splice(held.indexOf(h), 1);
	return h;
}

function start() {
	history.replaceState(null, '', A);
	document.body.innerHTML = '<main data-page="a">a</main>';
	prepare_spa_document();
	const r = new SpaRouter();
	routers.push(r);
	r.start();
	r.bust_page_cache();
	const reloads = vi.spyOn(r, 'reload').mockImplementation(() => {});
	const handed: string[] = [];
	vi.spyOn(r, 'load_document').mockImplementation((url) => void handed.push(url.pathname));
	return { r, reloads, handed };
}

/** Whether `p` has settled, a few tasks on. */
async function settled(p: Promise<unknown>): Promise<boolean> {
	let done = false;
	void p.then(() => (done = true));
	for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
	return done;
}

beforeEach(() => {
	init(link_boot());
	held = [];
	sessionStorage.removeItem('ogygia:soft-refresh-reload');
	window.fetch = (input, init) =>
		new Promise<Response>((resolve, reject) => {
			const url = new URL(String(input instanceof Request ? input.url : input), home);
			const signal = init?.signal ?? undefined;
			signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
			held.push({
				path: url.pathname,
				signal,
				answer: resolve,
				fail: () => reject(new TypeError('Failed to fetch'))
			});
		});
});
afterEach(async () => {
	for (const r of routers.splice(0)) r.supersede();
	await new Promise((r) => setTimeout(r, 0));
	window.fetch = real_fetch;
	vi.restoreAllMocks();
	history.replaceState(null, '', home);
});

test('a refresh whose answer cannot merge while a click navigation loads waits for it: the click lands, nothing reloads (#2894)', async () => {
	const { r, reloads } = start();
	const went = r.navigate(new URL(B, home));
	const refreshed = r.invalidateAll();
	(await asked(A)).answer(html(KIT_PAGE));
	const nav = await asked(B);
	expect(await settled(refreshed), 'the refresh waits for the navigation').toBe(false);
	expect(reloads).not.toHaveBeenCalled();
	nav.answer(html(ours('b')));
	await went;
	await refreshed;
	expect(document.querySelector('main')?.dataset.page).toBe('b');
	expect(location.pathname).toBe(B);
	expect(reloads).not.toHaveBeenCalled();
});

test('a refresh held for a click navigation ends when the navigation is handed to the browser, and never reloads (#2894)', async () => {
	const { r, reloads, handed } = start();
	const went = r.navigate(new URL(B, home));
	const refreshed = r.invalidateAll();
	(await asked(A)).answer(html(KIT_PAGE));
	const nav = await asked(B);
	expect(await settled(refreshed)).toBe(false);
	nav.answer(html(KIT_PAGE));
	await went;
	await refreshed;
	expect(handed).toEqual([B]);
	expect(reloads).not.toHaveBeenCalled();
});

test('a refresh held for a click navigation whose fetch fails ends, and never reloads (#2894)', async () => {
	const { r, reloads, handed } = start();
	const went = r.navigate(new URL(B, home));
	const refreshed = r.invalidateAll();
	(await asked(A)).answer(html(KIT_PAGE));
	const nav = await asked(B);
	expect(await settled(refreshed)).toBe(false);
	nav.fail();
	await went;
	await refreshed;
	expect(handed).toEqual([B]);
	expect(reloads).not.toHaveBeenCalled();
});

test('a refresh whose answer cannot merge after the click navigation went to the browser never reloads over its load, and says soft_refresh_failed, as the browser may keep the page for a download (#2894)', async () => {
	const { r, reloads, handed } = start();
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const went = r.navigate(new URL(B, home));
	const refreshed = r.invalidateAll();
	const refresh = await asked(A);
	const nav = await asked(B);
	nav.answer(html(KIT_PAGE));
	await went;
	expect(handed).toEqual([B]);
	refresh.answer(html(KIT_PAGE));
	await refreshed;
	expect(reloads).not.toHaveBeenCalled();
	expect(said.mock.calls.flat().join(' ')).toContain('soft_refresh_failed');
});

test('a refresh started after a hand-off still reloads when its answer cannot merge: right for a download or a 204, and over a load still coming (a known limit) (#2894)', async () => {
	const { r, reloads, handed } = start();
	const went = r.navigate(new URL(B, home));
	(await asked(B)).answer(html(KIT_PAGE));
	await went;
	expect(handed).toEqual([B]);
	const refreshed = r.invalidateAll();
	(await asked(A)).answer(html(KIT_PAGE));
	await refreshed;
	expect(reloads).toHaveBeenCalledTimes(1);
});

test('a refresh held for a click navigation dropped with no page (no hand-off) goes on to reload (#2894)', async () => {
	const { r, reloads, handed } = start();
	void r.navigate(new URL(B, home));
	const refreshed = r.invalidateAll();
	(await asked(A)).answer(html(KIT_PAGE));
	await asked(B);
	expect(await settled(refreshed)).toBe(false);
	r.supersede();
	await refreshed;
	expect(handed).toEqual([]);
	expect(reloads).toHaveBeenCalledTimes(1);
});

test('a refresh held for a click navigation stays held through a second click, and ends when that page goes in (#2894)', async () => {
	const C = '/soft-held-c';
	const { r, reloads } = start();
	void r.navigate(new URL(B, home));
	const refreshed = r.invalidateAll();
	(await asked(A)).answer(html(KIT_PAGE));
	await asked(B);
	const went = r.navigate(new URL(C, home));
	const nav = await asked(C);
	expect(await settled(refreshed), 'the refresh waits for the second click').toBe(false);
	expect(reloads).not.toHaveBeenCalled();
	nav.answer(html(ours('c')));
	await went;
	await refreshed;
	expect(location.pathname).toBe(C);
	expect(reloads).not.toHaveBeenCalled();
});
