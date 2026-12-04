// componentCssHead (src/plugin/css.ts): a router page's sheets are linked once per request, however
// many renders ask for them; off a request (a bare `router.fetch`) each call links its own.
import { afterEach, expect, test, vi } from 'vitest';
import { componentCssHead } from '../src/plugin/css.ts';
import { lazy_router_css, register_router_css, reset_router_css_keys } from '../src/router-css.ts';
import { set_request_event_stub } from './_stubs/server.request-event.ts';

afterEach(() => set_request_event_stub(null));

const Layout = {};
register_router_css(Layout, () => [{ key: '/app/layout.css', href: '/app/layout.css' }]);
const links = (head: string) => head.match(/<link /g)?.length ?? 0;

test('a second call in one request links nothing its first call linked', async () => {
	const event = { route: { id: '/css-once' } };
	set_request_event_stub(() => event);
	expect(links(await componentCssHead([Layout]))).toBe(1);
	expect(await componentCssHead([Layout])).toBe('');
	expect(await componentCssHead([Layout])).toBe('');
});

test('off a request, every call links its sheets', async () => {
	expect(links(await componentCssHead([Layout]))).toBe(1);
	expect(links(await componentCssHead([Layout]))).toBe(1);
});

test('a page that registered its CSS key as it loaded, while the registry gave no key lookup, says router_css_lazy_unkeyed once', async () => {
	const said: string[] = [];
	const spy = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		said.push(a.map(String).join(' '));
	});
	try {
		const Lazy = {};
		await lazy_router_css(Promise.resolve({ default: Lazy }), 'rcss:src/lib/Lazy.svelte');
		expect(await componentCssHead([Lazy])).toBe('');
		await componentCssHead([Lazy]);
	} finally {
		spy.mockRestore();
		reset_router_css_keys();
	}
	const lines = said.filter((s) => s.includes('router_css_lazy_unkeyed'));
	expect(lines).toHaveLength(1);
	expect(lines[0]).toContain('rcss%3Asrc%2Flib%2FLazy.svelte');
});
