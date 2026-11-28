// KIT'S ENV MODULE THAT RAN WITH NO ENV (KIT-PUBLIC-ENV, #2212): an island on a page that carries none
// read an empty env, and Kit's module runs once. A prerendered page reached from there by the router
// would read `undefined`, so the browser loads it whole. Its own file: what this frame's module read is
// this frame's.
import { afterEach, expect, test, vi } from 'vitest';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { page_env } from '../../src/runtime/kit-env-first.ts';
import { SpaRouter } from '../../src/runtime/router.ts';
import { runtime_session } from '../../src/runtime/session.ts';
import * as nav from '../../src/runtime/router-nav.ts';
import { FIXTURE_BUILD } from '../_stubs/server.kit-env.ts';

const MARK = '6'.repeat(24);
const RUNTIME = `<script type="module" data-ogygia-runtime src="/_app/og-rt.js" data-og-mark="${MARK}"></script>`;
const ASK = `<script type="application/ogygia-env-served" data-og-mark="${MARK}">${FIXTURE_BUILD}</script>`;
const served = `<!doctype html><html><head><meta name="ogygia-router" content="plain">${RUNTIME}</head><body><p>next</p>${ASK}</body></html>`;
const real_fetch = window.fetch;
afterEach(() => {
	window.fetch = real_fetch;
	vi.restoreAllMocks();
});

test("a page whose document's env module ran with no env goes to the browser whole, whatever the next page asks", async () => {
	init(link_boot());
	nav.init(link_boot());
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	window.fetch = async () =>
		new Response(served, { headers: { 'content-type': 'text/html', 'cache-control': 'no-store' } });
	const island = (await import('./fixtures/reads-kit-env.ts')) as { env: unknown };
	expect(island.env).toEqual({});
	document.body.innerHTML = '<p>first</p>';
	runtime_session.adopt_document_head();
	const r = new SpaRouter();
	const handed = vi.spyOn(r, 'hand_off').mockImplementation(() => {});
	await r.navigate(new URL('/served-none', location.href));
	expect(handed).toHaveBeenCalledOnce();
	expect(document.body.textContent).toContain('first');
	const parsed = (html: string) => new DOMParser().parseFromString(html, 'text/html');
	expect(page_env(parsed(served), true)).toBe(false);
	expect(page_env(parsed(RUNTIME), true)).toBe(false);
});
