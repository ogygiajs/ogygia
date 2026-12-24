// A LAKE'S KEPT COPY AND THE RESTORER (@ogygia/rewrite). A host whose shadow root the restorer
// restored waits, out of the page, for its sheets and its `ogygia:restored`. The copy the runtime
// puts in the page takes that wait (`__og_carry`); a copy a lake keeps aside never does, so the live
// host still gets both. The kept copy adopts the sheets the root waits for, so its remount paints
// styled (#3134).
import { afterEach, expect, test, vi } from 'vitest';
import type { PageGlobals } from '../../src/page-globals.ts';
import { restore, restore_adopt } from '../../../rewrite/src/restore.ts';
import { transformMarkup } from '../../../rewrite/src/reversible.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { subscribe_realms } from '../_hooks.ts';
import type { ClientRealm } from '../../src/runtime/client-plugins.ts';

const SHEET = '<template data-og-head="lake-card.shadow">b{color:rgb(255, 0, 0)}</template>';
const ENDPOINT = '/__ogygia__?id=restlake0001&props=W3t9XQ&exp=9999999999&sig=stub';
const LOST = 'closed_shadow_root_lost';

const w = window as PageGlobals & {
	__og_sheets?: unknown;
	__og_replace?: { mo: MutationObserver };
};
const realms: ClientRealm[] = [
	{
		name: 'rewrite',
		client: {
			hooks: {
				answerParsed({ fragment }) {
					restore(fragment as unknown as Element);
				},
				answerPlaced() {
					restore_adopt();
				}
			}
		}
	}
];

const real_fetch = window.fetch;
const home = location.href;
/** Fetches a test left hanging, failed at its end so none holds a download slot into the next. */
const hung: ((e: Error) => void)[] = [];
const unhear: (() => void)[] = [];
afterEach(() => {
	for (const off of unhear.splice(0)) off();
	for (const fail of hung.splice(0)) fail(new TypeError('Failed to fetch'));
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	document.body.innerHTML = '';
	document.head.querySelector('meta[name="ogygia-stored"]')?.remove();
	for (const t of Array.from(document.head.querySelectorAll('[data-og-head]'))) t.remove();
	w.__og_replace?.mo.disconnect();
	w.__og_replace = w.__og_sheets = w.__og_waiting = w.__og_restore_log = undefined;
	w.__og_restore = w.__og_restore_adopt = undefined;
	vi.restoreAllMocks();
	_reset();
});

function html_response(html: string, url: string): Response {
	const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
	Object.defineProperty(res, 'url', { value: new URL(url, location.origin).href });
	return res;
}

/** `<tag> hi </tag>` as a rewrite serves it: its server tree (`<b>server</b>`) folded away for the
 *  restorer to put back in a shadow root, which waits for the `lake-card.shadow` sheet. */
async function restorable(tag: string): Promise<string> {
	const s = await transformMarkup(
		`<${tag}> hi </${tag}>`,
		(h) =>
			SHEET +
			h.replace(
				new RegExp(`(<${tag}[^>]*)>([\\s\\S]*?)</${tag}>`),
				`$1 og-shadow="lake-card.shadow"><b>server</b><slot>$2</slot></${tag}>`
			),
		{ kind: 'region' }
	);
	expect(s.planned, 'the rewrite planned the host').toBeGreaterThan(0);
	return s.html;
}

/** The roots `ogygia:restored` is heard for from now on. */
function hear_restored(): ShadowRoot[] {
	const roots: ShadowRoot[] = [];
	const on = (e: Event) => roots.push((e as CustomEvent<{ root: ShadowRoot }>).detail.root);
	document.addEventListener('ogygia:restored', on);
	unhear.push(() => document.removeEventListener('ogygia:restored', on));
	return roots;
}

/** Drops the lake as a host's `{#if}` would, then puts it back vacant: it paints its kept copy. */
async function remount(lake: string): Promise<Element> {
	document.body.innerHTML = '';
	await new Promise((r) => setTimeout(r, 50));
	const box = document.createElement('div');
	box.innerHTML = lake;
	document.body.append(box);
	return box.firstElementChild!;
}

test('a cache lake a navigation brings in: its restored host gets its sheets and ogygia:restored, and its remount paints the root styled', async () => {
	const tag = 'lake-nav-card';
	const markup = await restorable(tag);
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="cache" entry="lake-restored-nav">${inner}</ogygia-region>`;
	window.fetch = async (input) =>
		html_response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>b</title></head><body>${lake(markup)}</body></html>`,
			String(input)
		);
	w.__og_restore = restore as NonNullable<PageGlobals['__og_restore']>;
	w.__og_restore_adopt = () => restore_adopt();
	document.body.innerHTML = '<p>a</p>';
	bootDev();
	const heard = hear_restored();
	await new SpaRouter().navigate(new URL('/lake-copy-restored-nav', location.href));
	const host = document.querySelector(tag)!;
	expect(host, 'the navigation brought the lake in').not.toBeNull();
	expect(host.shadowRoot?.querySelector('b')?.textContent, 'the root is restored').toBe('server');
	expect(host.shadowRoot!.adoptedStyleSheets.length, 'the live root adopts its sheet').toBe(1);
	expect(heard, 'the live host hears ogygia:restored').toEqual([host.shadowRoot]);

	const shown = await remount(lake(''));
	const again = shown.querySelector(tag)!;
	expect(again?.shadowRoot?.querySelector('b')?.textContent, 'the remount paints the root').toBe(
		'server'
	);
	expect(again.shadowRoot!.adoptedStyleSheets.length, 'the repainted root is styled').toBe(1);
});

test("a stored page's swr lake whose refresh answers a restored host: the live host gets its sheets and ogygia:restored, and its remount paints the root styled", async () => {
	const tag = 'lake-answer-card';
	const markup = await restorable(tag);
	const out: ((r: Response) => void)[] = [];
	window.fetch = () =>
		new Promise<Response>((resolve, fail) => {
			out.push(resolve);
			hung.push(fail);
		});
	const meta = document.createElement('meta');
	meta.name = 'ogygia-stored';
	document.head.append(meta);
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="swr" when="load" entry="lake-restored-answer" endpoint="${ENDPOINT}">${inner}</ogygia-region>`;
	document.body.innerHTML = lake('<p>stored</p>');
	subscribe_realms(realms);
	bootDev(realms);
	const heard = hear_restored();
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(1);
	out[0](html_response(markup, ENDPOINT));
	const page = document.querySelector('ogygia-region')!;
	await expect.poll(() => page.hasAttribute('data-revalidated'), { timeout: 5_000 }).toBe(true);
	const host = page.querySelector(tag)!;
	expect(host.shadowRoot?.querySelector('b')?.textContent, 'the root is restored').toBe('server');
	expect(host.shadowRoot!.adoptedStyleSheets.length, 'the live root adopts its sheet').toBe(1);
	expect(heard, 'the live host hears ogygia:restored').toEqual([host.shadowRoot]);

	const shown = await remount(lake(''));
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(2);
	const again = shown.querySelector(tag)!;
	expect(again?.shadowRoot?.querySelector('b')?.textContent, 'the remount paints the root').toBe(
		'server'
	);
	expect(again.shadowRoot!.adoptedStyleSheets.length, 'the repainted root is styled').toBe(1);
});

test("a closed declarative shadow root in a lake refresh's answer is said once for each copy put in the page, not for the copy the lake keeps", async () => {
	const said: string[] = [];
	const real_warn = console.warn;
	vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		const text = a.map(String).join(' ');
		if (text.includes(LOST)) said.push(text);
		else real_warn(...a);
	});
	const out: ((r: Response) => void)[] = [];
	window.fetch = () =>
		new Promise<Response>((resolve, fail) => {
			out.push(resolve);
			hung.push(fail);
		});
	const meta = document.createElement('meta');
	meta.name = 'ogygia-stored';
	document.head.append(meta);
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="swr" when="load" entry="lake-closed-answer" endpoint="${ENDPOINT}">${inner}</ogygia-region>`;
	document.body.innerHTML = lake('<p>stored</p>');
	bootDev();
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(1);
	out[0](
		html_response(
			'<x-shut><template shadowrootmode="closed"><b>shut</b></template></x-shut>',
			ENDPOINT
		)
	);
	const page = document.querySelector('ogygia-region')!;
	await expect.poll(() => page.hasAttribute('data-revalidated'), { timeout: 5_000 }).toBe(true);
	expect(said.length, 'said once, for the copy the morph put in the page').toBe(1);
	expect(said[0]).toContain(`https://ogygiajs.dev/e/${LOST}`);
	const shown = await remount(lake(''));
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(2);
	expect(shown.querySelector('x-shut'), 'the remount paints the kept copy').not.toBeNull();
	expect(said.length, 'the remount says it again, once, for the copy it puts in the page').toBe(2);
});

test('a cache lake a navigation brings in with a closed declarative shadow root: its remount says the root is lost once more, and keeping the copy says nothing', async () => {
	const said: string[] = [];
	const real_warn = console.warn;
	vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		const text = a.map(String).join(' ');
		if (text.includes(LOST)) said.push(text);
		else real_warn(...a);
	});
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="cache" entry="lake-closed-nav">${inner}</ogygia-region>`;
	window.fetch = async (input) =>
		html_response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><title>b</title></head><body>${lake('<x-shut><template shadowrootmode="closed"><b>shut</b></template></x-shut>')}</body></html>`,
			String(input)
		);
	document.body.innerHTML = '<p>a</p>';
	bootDev();
	await new SpaRouter().navigate(new URL('/lake-copy-closed-nav', location.href));
	expect(document.querySelector('x-shut'), 'the navigation brought the lake in').not.toBeNull();
	const before = said.length;

	const shown = await remount(lake(''));
	expect(shown.querySelector('x-shut'), 'the remount paints the kept copy').not.toBeNull();
	expect(said.length - before, 'the remount says the lost root once').toBe(1);
	expect(said.at(-1)).toContain(`https://ogygiajs.dev/e/${LOST}`);
	expect(said.at(-1)).toContain('<x-shut>');
	expect(
		before,
		'said once at the navigation, for the copy put in the page; the kept copy said nothing'
	).toBe(1);
});

/** Every fetch waits in the returned list for the test to answer it. */
function held_fetches(): ((r: Response) => void)[] {
	const out: ((r: Response) => void)[] = [];
	window.fetch = () =>
		new Promise<Response>((resolve, fail) => {
			out.push(resolve);
			hung.push(fail);
		});
	return out;
}

test("a stored page's swr lake whose refresh answers a restored host with another restored host in its shadow tree: the remount paints both roots styled", async () => {
	// (two restored hosts, the inner one in the outer one's server tree, as the restorer reads them)
	const markup = `${SHEET}<template data-og-head="lake-inner.shadow">i{color:rgb(0, 0, 255)}</template><lake-outer og-h="1" og-shadow="lake-card.shadow"><b>outer</b><lake-inner og-h="2" og-shadow="lake-inner.shadow"><i>inner</i><slot><!--og-c 2.0 t--> x </slot></lake-inner><slot><!--og-c 1.0 t--> hi </slot></lake-outer>`;
	const out = held_fetches();
	const meta = document.createElement('meta');
	meta.name = 'ogygia-stored';
	document.head.append(meta);
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="swr" when="load" entry="lake-restored-nested" endpoint="${ENDPOINT}">${inner}</ogygia-region>`;
	document.body.innerHTML = lake('<p>stored</p>');
	subscribe_realms(realms);
	bootDev(realms);
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(1);
	out[0](html_response(markup, ENDPOINT));
	const page = document.querySelector('ogygia-region')!;
	await expect.poll(() => page.hasAttribute('data-revalidated'), { timeout: 5_000 }).toBe(true);
	const live = page.querySelector('lake-outer')!.shadowRoot!;
	expect(live.adoptedStyleSheets.length, 'the live outer root adopts its sheet').toBe(1);
	expect(
		live.querySelector('lake-inner')?.shadowRoot?.adoptedStyleSheets.length,
		'the live inner root adopts its sheet'
	).toBe(1);

	const shown = await remount(lake(''));
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(2);
	const outer = shown.querySelector('lake-outer')!.shadowRoot!;
	expect(outer.adoptedStyleSheets.length, 'the repainted outer root is styled').toBe(1);
	const inner = outer.querySelector('lake-inner')!.shadowRoot!;
	expect(inner.querySelector('i')?.textContent, 'the repainted inner root is there').toBe('inner');
	expect(inner.adoptedStyleSheets.length, 'the repainted inner root is styled').toBe(1);
});

test('a cache lake whose copy expired and was fetched again with on-expire="fetch" paints the answer’s restored root styled at its next remount', async () => {
	const tag = 'lake-expired-card';
	const markup = await restorable(tag);
	const out = held_fetches();
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="cache" on-expire="fetch" max-age="400" when="load" entry="lake-restored-expired" endpoint="${ENDPOINT}">${inner}</ogygia-region>`;
	document.body.innerHTML = lake('<p>server</p>');
	subscribe_realms(realms);
	bootDev(realms);
	// the copy of the first markup outlives its max-age: the remount fetches the lake again
	await new Promise((r) => setTimeout(r, 500));
	const fetched = await remount(lake(''));
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(1);
	out[0](html_response(markup, ENDPOINT));
	await expect.poll(() => fetched.hasAttribute('data-revalidated'), { timeout: 5_000 }).toBe(true);
	expect(fetched.querySelector(tag)?.shadowRoot?.adoptedStyleSheets.length, 'the live root').toBe(
		1
	);

	// the answer's copy is fresh: the next remount paints it from the cache, fetching nothing
	const shown = await remount(lake(''));
	const host = shown.querySelector(tag)!;
	expect(host?.shadowRoot?.querySelector('b')?.textContent, 'the remount paints the root').toBe(
		'server'
	);
	expect(host.shadowRoot!.adoptedStyleSheets.length, 'the repainted root is styled').toBe(1);
	expect(out.length, 'the fresh copy is painted, not fetched').toBe(1);
});
