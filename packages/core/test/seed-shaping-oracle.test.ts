/**
 * SEED SHAPING'S ORACLE (rules builds and dev): what the build's `datashake()` answer said must hold
 * at run time. A render whose page look-up was skipped (its tree "reads no page.data") reads no key
 * of it (`rule_hole_page_read_unpredicted`); a shaped page seed names the keys it left out, so the
 * browser can tell when island code reads one (`rule_seed_key_unshipped`).
 */
import { describe, expect, it } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { install_server_rules, server_rules } from '../src/server/rules.ts';
import { prepare_render_page, render_page } from '../src/server/render-page.ts';
import { unshipped_attr, unshipped_keys } from '../src/server/seed-shape.ts';

install_server_rules();
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A remote call rendering for the page at its Referer. */
function remote_event(path = '/p/alpha'): RequestEvent {
	return {
		url: new URL('https://a.test/_app/remote/abc/header'),
		request: new Request('https://a.test/_app/remote/abc/header', {
			headers: { referer: `https://a.test${path}` }
		}),
		params: {},
		route: { id: null },
		isRemoteRequest: true,
		fetch: async () => new Response(''),
		cookies: { get: () => undefined }
	} as unknown as RequestEvent;
}

const reads_on = (path: string): string[] =>
	(server_rules.broken().find((b) => b.code === 'rule_hole_page_read_unpredicted')?.detail ?? '')
		.split('; ')
		.filter((read) => read.endsWith(` on ${path}`));

describe('a render whose page look-up the build skipped', () => {
	it('reads no page.data key, or a rule breaks naming the key and the page', async () => {
		const event = remote_event();
		await prepare_render_page(event, undefined, false);
		const page = render_page({}, event)! as { data: Record<string, unknown> };
		expect(reads_on('/p/alpha')).toEqual([]);
		// (a thenable check is no read)
		expect((page.data as { then?: unknown }).then).toBeUndefined();
		expect(page.data.user).toBeUndefined();
		await tick();
		expect(reads_on('/p/alpha')).toEqual(['page.data.user on /p/alpha']);
	});

	it('reads no page.params or page.route either (only the look-up gives them), or a rule breaks', async () => {
		const event = remote_event('/p/beta');
		await prepare_render_page(event, undefined, false);
		const page = render_page({}, event)! as {
			params: Record<string, string>;
			route: { id: string | null };
			url: URL;
			status: number;
		};
		const said = () =>
			server_rules.broken().find((b) => b.code === 'rule_hole_page_read_unpredicted')?.detail ?? '';
		expect(page.url.pathname).toBe('/p/beta');
		expect(page.status).toBe(200);
		await tick();
		expect(said()).not.toContain('/p/beta');
		expect(page.params).toEqual({});
		expect(page.route.id).toBeNull();
		await tick();
		expect(said()).toContain('page.params on /p/beta');
		expect(said()).toContain('page.route on /p/beta');
	});
});

describe('the keys a shaped seed leaves out', () => {
	it('are named, sorted; a seed shipped whole names none', () => {
		const data = { b: 1, a: 2, kept: 3 };
		expect(unshipped_keys(data, new Set(['kept']))).toEqual(['a', 'b']);
		expect(unshipped_keys(data, 'all')).toEqual([]);
		expect(unshipped_keys(data, null)).toEqual([]);
		expect(unshipped_keys([1], new Set())).toEqual([]);
		expect(unshipped_attr(data, new Set(['a', 'b', 'kept']))).toBe('');
		expect(unshipped_attr({ 'x"<': 1 }, new Set())).toBe(
			' data-ogygia-page-unshipped="[&quot;x\\&quot;&lt;&quot;]"'
		);
	});
});
