// The keys the build read for Kit pages reach the route config through the handle module: a key
// outside them, read on a Kit page, is said unclaimed; with no list, none is.
import { afterAll, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ building: false, browser: false, dev: false, version: 'test' }));
(globalThis as { __OGYGIA_ROUTE_CONFIG_KEYS__?: string }).__OGYGIA_ROUTE_CONFIG_KEYS__ = 'stamp';
await import('../src/hooks.ts');
const { route_config, set_page_route_config, clear_route_config } =
	await import('../src/plugin/routes.ts');

afterAll(() => {
	delete (globalThis as { __OGYGIA_ROUTE_CONFIG_KEYS__?: string }).__OGYGIA_ROUTE_CONFIG_KEYS__;
	clear_route_config();
});

const unclaimed = (said: { mock: { calls: unknown[][] } }): number =>
	said.mock.calls.filter((c) => String(c[0]).includes('route_config_key_unclaimed')).length;

it('a key the build did not read for Kit pages is said unclaimed when a plugin reads it on a Kit page', () => {
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		expect(route_config('stamp', '/docs', '/docs')).toBeUndefined();
		expect(unclaimed(said)).toBe(0);
		expect(route_config('other', '/docs', '/docs')).toBeUndefined();
		expect(unclaimed(said)).toBe(1);
	} finally {
		said.mockRestore();
	}
});

it('with no list of the keys the build read, no key is said unclaimed', () => {
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		set_page_route_config({ '/docs': { other: 1 } });
		expect(route_config('another', '/docs', '/docs')).toBeUndefined();
		expect(route_config('other', '/docs', '/docs')).toBe(1);
		expect(unclaimed(said)).toBe(0);
	} finally {
		said.mockRestore();
	}
});
