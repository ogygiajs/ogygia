// A SOFT REFRESH TAKES ONLY THIS ORIGIN'S PAGE. `invalidateAll` re-reads the page on screen and
// merges its head and page data in place. A fetch of it that ended on another origin (a redirect
// the browser followed) is not this page: nothing of it is merged, as a navigation landing there
// is never swapped in (runtime/router-nav.ts `navigate`).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { prepare_spa_document } from '../../src/runtime/seeds.ts';
import { page_state } from '../../src/shims/page-store.svelte.ts';

const real_fetch = window.fetch;
const home = location.href;

// (the seed bears the response mark its head's runtime stand-in bears, as the handle writes them:
// a seed without it is not the server's once side channels are marked, test/browser/side-channel-seeds.test.ts)
const MARK = ' data-og-mark="50f7f0e15ea50f7f0e15ea"';

const page = (who: string) =>
	`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"><meta name="soft-page" content="${who}"><title>page ${who}</title><script type="application/x-runtime-stand-in" data-ogygia-runtime${MARK}>\x3C/script></head><body><p>${who}</p><script type="application/ogygia-page" data-og-format="json"${MARK}>${JSON.stringify({ url: home, data: { who } })}\x3C/script></body></html>`;

/** An answer the browser got by following a redirect to `url`. */
function landed(html: string, url: string): Response {
	const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
	Object.defineProperty(res, 'url', { value: url });
	Object.defineProperty(res, 'redirected', { value: true });
	return res;
}

beforeEach(async () => {
	init(link_boot());
	const marker = document.createElement('meta');
	marker.name = 'ogygia-router';
	document.head.append(marker);
	document.title = 'page a';
	document.body.innerHTML = '<p>a</p>';
	prepare_spa_document();
	window.fetch = async () =>
		new Response(page('a'), { status: 200, headers: { 'content-type': 'text/html' } });
	const r = new SpaRouter();
	r.start();
	await r.invalidateAll();
	expect((page_state.data as { who?: string }).who).toBe('a');
});
afterEach(() => {
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	sessionStorage.removeItem('ogygia:soft-refresh-reload');
	// (a fetched page's head brought its runtime stand-in)
	for (const el of document.head.querySelectorAll('script[data-ogygia-runtime]')) el.remove();
});

test('invalidateAll whose fetch landed on another origin merges nothing and hands the page to the browser', async () => {
	window.fetch = async () => landed(page('other'), 'https://other.example/landing');
	const r = new SpaRouter();
	const reload = vi.spyOn(r, 'reload').mockImplementation(() => {});
	r.start();
	await r.invalidateAll();
	expect(document.title).toBe('page a');
	expect(document.head.querySelector('meta[name="soft-page"][content="other"]')).toBeNull();
	expect((page_state.data as { who?: string }).who).toBe('a');
	expect(reload).toHaveBeenCalledOnce();
});

test('a soft refresh that lands on another origin at the same path and search keeps the page’s own head', async () => {
	const same_path = new URL(location.pathname + location.search, 'https://other.example').href;
	window.fetch = async () => landed(page('other'), same_path);
	const r = new SpaRouter();
	const reload = vi.spyOn(r, 'reload').mockImplementation(() => {});
	r.start();
	await r.invalidateAll();
	expect(document.title).toBe('page a');
	expect(document.head.querySelector('meta[name="soft-page"][content="other"]')).toBeNull();
	expect((page_state.data as { who?: string }).who).toBe('a');
	expect(reload).toHaveBeenCalledOnce();
});

test('invalidateAll whose answer is no ogygia csr=false page merges nothing and hands the page to the browser', async () => {
	const kit_page = page('kit').replace('content="false"', 'content="true"');
	window.fetch = async () =>
		new Response(kit_page, { status: 200, headers: { 'content-type': 'text/html' } });
	const r = new SpaRouter();
	const reload = vi.spyOn(r, 'reload').mockImplementation(() => {});
	r.start();
	await r.invalidateAll();
	expect(document.title).toBe('page a');
	expect((page_state.data as { who?: string }).who).toBe('a');
	expect(reload).toHaveBeenCalledOnce();
});

test('invalidateAll whose answer carries no router meta still refreshes (#2277)', async () => {
	const routerless = page('routerless').replace('<meta name="ogygia-router" content="plain">', '');
	window.fetch = async () =>
		new Response(routerless, { status: 200, headers: { 'content-type': 'text/html' } });
	const r = new SpaRouter();
	const reload = vi.spyOn(r, 'reload').mockImplementation(() => {});
	r.start();
	await r.invalidateAll();
	expect((page_state.data as { who?: string }).who).toBe('routerless');
	expect(reload).not.toHaveBeenCalled();
});

test('invalidateAll whose fetch failed says soft_refresh_failed and keeps the page', async () => {
	window.fetch = async () => {
		throw new TypeError('Failed to fetch');
	};
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const r = new SpaRouter();
	const reload = vi.spyOn(r, 'reload').mockImplementation(() => {});
	try {
		r.start();
		await r.invalidateAll();
		expect(said.mock.calls.flat().join(' ')).toContain('soft_refresh_failed');
	} finally {
		said.mockRestore();
	}
	expect((page_state.data as { who?: string }).who).toBe('a');
	expect(reload).not.toHaveBeenCalled();
});

test('invalidateAll whose fetch was redirected to another page of this origin merges nothing and hands the page to the browser', async () => {
	window.fetch = async () => landed(page('login'), new URL('/login', home).href);
	const r = new SpaRouter();
	const reload = vi.spyOn(r, 'reload').mockImplementation(() => {});
	r.start();
	await r.invalidateAll();
	expect(document.title).toBe('page a');
	expect(document.head.querySelector('meta[name="soft-page"][content="login"]')).toBeNull();
	expect((page_state.data as { who?: string }).who).toBe('a');
	expect(reload).toHaveBeenCalledOnce();
});

test('two refreshes in a row whose answers cannot merge reload once, and the second says why it kept the page', async () => {
	const kit_page = page('kit').replace('content="false"', 'content="true"');
	window.fetch = async () =>
		new Response(kit_page, { status: 200, headers: { 'content-type': 'text/html' } });
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const r = new SpaRouter();
	const reload = vi.spyOn(r, 'reload').mockImplementation(() => {});
	try {
		r.start();
		await r.invalidateAll();
		await r.invalidateAll();
		expect(said.mock.calls.flat().join(' ')).toContain('soft_refresh_failed');
	} finally {
		said.mockRestore();
	}
	expect(reload).toHaveBeenCalledOnce();
	expect((page_state.data as { who?: string }).who).toBe('a');
});

test('a refresh whose answer cannot merge, where session storage refuses the reload mark, keeps the page and says so', async () => {
	const kit_page = page('kit').replace('content="false"', 'content="true"');
	window.fetch = async () =>
		new Response(kit_page, { status: 200, headers: { 'content-type': 'text/html' } });
	const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
		throw new DOMException('the quota is full', 'QuotaExceededError');
	});
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const r = new SpaRouter();
	const reload = vi.spyOn(r, 'reload').mockImplementation(() => {});
	try {
		r.start();
		await r.invalidateAll();
		expect(said.mock.calls.flat().join(' ')).toContain('soft_refresh_failed');
	} finally {
		said.mockRestore();
		refuse.mockRestore();
	}
	expect(reload).not.toHaveBeenCalled();
	expect((page_state.data as { who?: string }).who).toBe('a');
});

test('invalidateAll answered with an error page that is not ogygia’s says soft_refresh_failed with its status and keeps the page', async () => {
	window.fetch = async () =>
		new Response('<!doctype html><title>Bad gateway</title><h1>502</h1>', {
			status: 502,
			headers: { 'content-type': 'text/html' }
		});
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const r = new SpaRouter();
	const reload = vi.spyOn(r, 'reload').mockImplementation(() => {});
	try {
		r.start();
		await r.invalidateAll();
		const words = said.mock.calls.flat().join(' ');
		expect(words).toContain('soft_refresh_failed');
		expect(words).toContain('502');
	} finally {
		said.mockRestore();
	}
	expect(reload).not.toHaveBeenCalled();
	expect(document.title).toBe('page a');
	expect((page_state.data as { who?: string }).who).toBe('a');
});
