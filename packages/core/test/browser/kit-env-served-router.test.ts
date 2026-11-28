// THE ROUTER AND A PRERENDERED PAGE'S ENV (KIT-PUBLIC-ENV, #2212): a region's module can run before
// the prerendered page that needs the served env is the open one (a prefetch warms it) or before its
// ask is in the document (a morph places the page's regions first), so the router asks as it reads the
// fetched page, by that page's own mark: a warm waits for the env alone, never the open page, and a
// navigation has the env in before it swaps the page in.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Downloads } from '@ogygia/tooling/vitest/downloads';
import { app_code, holding, page_env } from '../../src/runtime/kit-env-first.ts';
import { import_file } from '../../src/runtime/import-again.ts';
import { is_warmed_module } from '../../src/runtime/island-warm.ts';
import { code_url_or_refuse } from '../../src/runtime/code-origins.ts';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { L_PAGE_ENV, L_VOUCH_PAGE_ANSWER } from '../../src/runtime/boot-link-index.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import * as nav from '../../src/runtime/router-nav.ts';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

const ISLAND = '/test/browser/fixtures/reads-kit-env.ts';
const MARK = 'f'.repeat(24);
const FORGED = '0'.repeat(24);
const downloads = new Downloads();
const load = (copy: string) =>
	app_code(() =>
		import_file<{ env: Record<string, unknown> }>(code_url_or_refuse(`${ISLAND}?${copy}`))
	);

const real_fetch = window.fetch;
const home = location.href;
const region = (copy: string) =>
	`<ogygia-region wake="load" entry="${ISLAND}?${copy}"><p>next</p></ogygia-region>`;
const next_page = (ask_mark: string, body = '') =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><script type="module" data-ogygia-runtime src="/_app/og-rt.js" data-og-mark="${MARK}"></script></head><body><p>next</p>${body}<script type="application/ogygia-env-served" data-og-mark="${ask_mark}">${FIXTURE_BUILD}</script></body></html>`;
let served = '';
const link = link_boot();
const real_env = link[L_PAGE_ENV]!;
const real_vouch = link[L_VOUCH_PAGE_ANSWER];
const prefetch = (path: string) =>
	nav.fetch_page(new URL(path, location.href).href, undefined, 'prefetch');

beforeEach(() => {
	nav.init(link);
	window.fetch = async () =>
		new Response(served, {
			headers: { 'content-type': 'text/html', 'cache-control': 'private, max-age=60' }
		});
});
afterEach(() => {
	window.fetch = real_fetch;
	link[L_PAGE_ENV] = real_env;
	link[L_VOUCH_PAGE_ANSWER] = real_vouch;
	history.replaceState(null, '', home);
	for (const el of document.head.querySelectorAll('[data-ogygia-runtime]')) el.remove();
	vi.restoreAllMocks();
});

test('a prefetched page whose ask is not marked as its own asks for nothing', async () => {
	served = next_page(FORGED);
	await prefetch('/served-forged');
	expect(page_env(new DOMParser().parseFromString(served, 'text/html'), false)).toBe(null);
	expect(downloads.named('/kit-app/env.js')).toEqual([]);
});

test("a prefetched page the router cannot vouch for (another server's answer) asks for nothing and warms nothing", async () => {
	const asked = vi.fn(real_env);
	link[L_PAGE_ENV] = asked;
	link[L_VOUCH_PAGE_ANSWER] = () => null;
	served = next_page(MARK, region('unvouched'));
	await prefetch('/served-unvouched');
	await new Promise((r) => setTimeout(r, 20));
	expect(asked).not.toHaveBeenCalled();
	expect(is_warmed_module(`${ISLAND}?unvouched`)).toBe(false);
});

test("a prefetch whose env never comes holds nothing of the open page, and warms nothing of the page's", async () => {
	link[L_PAGE_ENV] = () => new Promise(() => {});
	served = next_page(MARK, region('never'));
	await prefetch('/served-never');
	expect(holding()).toBe(false);
	expect(await app_code(async () => 'at once')).toBe('at once');
	expect(is_warmed_module(`${ISLAND}?never`)).toBe(false);
});

test('a prefetch whose env failed warms nothing: the module that reads it runs once, so it waits for the page', async () => {
	link[L_PAGE_ENV] = async () => false;
	served = next_page(MARK, region('failed'));
	await prefetch('/served-failed');
	await new Promise((r) => setTimeout(r, 20));
	expect(is_warmed_module(`${ISLAND}?failed`)).toBe(false);
});

test('a prefetch of a prerendered page has the served env in before the island it warms runs', async () => {
	served = next_page(MARK, region('prefetched-served'));
	await prefetch('/served-next');
	await downloads.loading('prefetched-served');
	expect((await load('prefetched-served')).env).toEqual({ PUBLIC_REGION: 'deployed' });
});

test("a fetched page's own preload of env.js never reaches the document, where nothing would use it; the open page's stays", () => {
	const preload = '<link rel="modulepreload" href="./_app/env.js">';
	const ask = '<script type="application/ogygia-env-served"';
	const html = next_page(MARK).replace(ask, preload + ask);
	const fetched = new DOMParser().parseFromString(html, 'text/html');
	void page_env(fetched, false);
	expect(fetched.querySelector('link')).toBeNull();
	const script = document.createElement('script');
	script.type = 'x';
	script.setAttribute('data-ogygia-runtime', '');
	script.setAttribute('data-og-mark', MARK);
	document.head.append(script);
	document.body.innerHTML = `${preload}<script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`;
	void page_env(document, false);
	expect(document.body.querySelector('link')).not.toBeNull();
	document.body.innerHTML = '';
});

test('a navigation to a prerendered page swaps it in once its env is in, and no sooner', async () => {
	let let_in: (served: boolean) => void = () => {};
	const waiting = new Promise<boolean>((resolve) => (let_in = resolve));
	link[L_PAGE_ENV] = () => waiting;
	document.body.innerHTML = '<p>first</p>';
	runtime_session.adopt_document_head();
	served = next_page(MARK);
	const going = new SpaRouter().navigate(new URL('/served-nav', location.href));
	await new Promise((r) => setTimeout(r, 100));
	expect(document.body.textContent).toContain('first');
	let_in(true);
	await going;
	expect(document.body.textContent).toContain('next');
});

test('a navigation that is taken over while it waits for an env that never comes ends, and the newer page goes in', async () => {
	link[L_PAGE_ENV] = (doc) =>
		doc.body.textContent?.includes('never') ? new Promise(() => {}) : null;
	document.body.innerHTML = '<p>first</p>';
	const r = new SpaRouter();
	served = next_page(MARK, '<p>never</p>');
	const left = r.navigate(new URL('/served-held', location.href));
	await new Promise((done) => setTimeout(done, 50));
	served = next_page(MARK, '<p>newer</p>');
	await r.navigate(new URL('/served-newer', location.href));
	await left;
	expect(document.body.textContent).toContain('newer');
});

test('a navigation whose document turns out, as its wait ends, to have read another env goes to the browser whole', async () => {
	const answers: (Promise<boolean> | false)[] = [Promise.resolve(true), false];
	link[L_PAGE_ENV] = () => answers.shift()!;
	const r = new SpaRouter();
	const handed = vi.spyOn(r, 'hand_off').mockImplementation(() => {});
	served = next_page(MARK, '<p>other env</p>');
	await r.navigate(new URL('/served-lost', location.href));
	expect(handed).toHaveBeenCalledOnce();
	expect(document.body.textContent).not.toContain('other env');
});
