/**
 * The routes a process learned for its page paths, for lookups that run only the loads they need
 * (#2371): at most PAGE_ROUTES_KEPT paths, the least recently used going first. A path a lookup
 * keeps using stays known however many other paths are seen.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));

const ROUTE = '/shop/[slug]';
const {
	configure_render_page,
	note_page_route,
	plan_lookup,
	PAGE_ROUTES_KEPT,
	reset_page_lookups
} = await import('../src/server/render-page.ts');

const need = new Set(['locale']);
const at = (path: string) => new URL(`https://app.test${path}`);

beforeEach(() => {
	configure_render_page({
		warn: null,
		nodes: { [ROUTE]: { nodes: [['locale'], ['heavy']], universal: false } }
	});
	reset_page_lookups();
});

describe('the routes a process learned for its page paths', () => {
	it('keep a path a lookup used a moment ago after PAGE_ROUTES_KEPT other paths are seen', () => {
		note_page_route('/shop/hot', ROUTE);
		for (let i = 0; i < PAGE_ROUTES_KEPT - 1; i++) note_page_route(`/shop/p${i}`, ROUTE);
		expect(plan_lookup(at('/shop/hot'), need)?.mask).toBe('10');
		note_page_route('/shop/one-more', ROUTE);
		expect(plan_lookup(at('/shop/hot'), need)?.mask).toBe('10');
		expect(plan_lookup(at('/shop/p0'), need)).toBeNull();
	});

	it('keep a path whose page is seen again after PAGE_ROUTES_KEPT other paths are seen', () => {
		note_page_route('/shop/hot', ROUTE);
		for (let i = 0; i < PAGE_ROUTES_KEPT - 1; i++) note_page_route(`/shop/p${i}`, ROUTE);
		note_page_route('/shop/hot', ROUTE);
		note_page_route('/shop/one-more', ROUTE);
		expect(plan_lookup(at('/shop/hot'), need)?.mask).toBe('10');
	});

	it('keep a path used between each made-up path of a flood, and stay bounded', () => {
		note_page_route('/shop/hot', ROUTE);
		for (let i = 0; i < PAGE_ROUTES_KEPT * 4; i++) {
			note_page_route(`/shop/made-up-${i}`, ROUTE);
			if (i % (PAGE_ROUTES_KEPT - 1) === 0) plan_lookup(at('/shop/hot'), need);
		}
		expect(plan_lookup(at('/shop/hot'), need)?.mask).toBe('10');
		const known = Array.from({ length: PAGE_ROUTES_KEPT * 4 }, (_, i) =>
			plan_lookup(at(`/shop/made-up-${i}`), need)
		).filter((plan) => plan !== null).length;
		expect(known).toBe(PAGE_ROUTES_KEPT - 1);
	});
});
