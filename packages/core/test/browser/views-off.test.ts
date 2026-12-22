// WITH VIEWS OFF NOTHING SENDS A VIEW ID (runtime/view-id.ts): the page of
// test/browser/views.test.ts in a build where no plugin turned views on. The head's early start, a
// hole's fetch, a batch, a router navigation and a prefetch go out without `x-ogygia-view`, and the
// boot's link ends at its last numbered place.
import { afterAll, beforeEach, expect, test, vi } from 'vitest';
import { lifeOf, scope } from '@ogygia/machine';

const VIEW = 'x-ogygia-view';

const asked: Array<{ path: string; method: string; view: string | null }> = [];
const real_fetch = window.fetch;
window.fetch = async (input, init) => {
	const request = new Request(input, init);
	const url = new URL(request.url);
	asked.push({ path: url.pathname, method: request.method, view: request.headers.get(VIEW) });
	if (url.pathname.startsWith('/views-off'))
		return new Response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"></head><body><p>${url.pathname}</p></body></html>`,
			{ status: 200, headers: { 'content-type': 'text/html' } }
		);
	return new Response('<p>hole</p>', { status: 200, headers: { 'content-type': 'text/html' } });
};

const { link_boot } = await import('../../src/runtime/boot-link.ts');
const { init } = await import('../../src/runtime/lazy-link.ts');
const { L_VIEW } = await import('../../src/runtime/boot-link-index.ts');
const { start_hole } = await import('../../src/runtime/hole-fetch.ts');
const { streamFrames } = await import('../../src/runtime/frame-nav.ts');
const { early_holes_head } = await import('../../src/early-holes-head.ts');
const { adopt_early_holes } = await import('../../src/runtime/early-holes.ts');
const { _reset } = await import('../_frames.ts');
init(link_boot());
const nav = await import('../../src/runtime/router-nav.ts');
const { SpaRouter } = await import('../../src/runtime/router.ts');
const { prepare_spa_document } = await import('../../src/runtime/seeds.ts');
const { runtime_session } = await import('../../src/runtime/session.ts');

const home = location.href;
const ep = (sig: string) => `/__ogygia__?id=bbbbbbbbbbbb&props=${sig}&exp=9999999999&sig=${sig}`;

let r: InstanceType<typeof SpaRouter>;
beforeEach(() => {
	asked.length = 0;
	init(link_boot());
	nav.bust_page_cache();
	document.body.innerHTML = '<p>first</p>';
	runtime_session.adopt_document_head();
	prepare_spa_document();
	r = new SpaRouter();
	vi.spyOn(r, 'hand_off').mockImplementation(() => {
		if (r.nav.now.kind !== 'idle') r.nav.$go('idle');
	});
	vi.spyOn(r, 'reload').mockImplementation(() => {});
});
afterAll(() => {
	window.fetch = real_fetch;
	history.replaceState(null, '', home);
	document.body.innerHTML = '';
	_reset();
});

test('with views off the boot link has no view and no fetch carries a view id', async () => {
	expect(link_boot()).toHaveLength(L_VIEW);
	const parsed = new DOMParser().parseFromString(
		`<head>${early_holes_head([ep('e1'), ep('e2')])}</head>`,
		'text/html'
	);
	const placed: HTMLScriptElement[] = [];
	for (const from of parsed.head.querySelectorAll('script')) {
		const s = document.createElement('script');
		for (const a of from.attributes) s.setAttribute(a.name, a.value);
		s.textContent = from.textContent;
		document.head.append(s);
		placed.push(s);
	}
	for (const s of placed) s.remove();
	const visit = scope();
	adopt_early_holes(lifeOf(visit));
	await start_hole(ep('h1'));
	await streamFrames([ep('s1'), ep('s2')], 'page', lifeOf(visit));
	await r.navigate(new URL('/views-off-next', location.href));
	await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
	await nav.fetch_page(new URL('/views-off-prefetch', location.href).href, undefined, 'prefetch');
	visit.close();
	const paths = asked.map((a) => a.path);
	expect(paths).toContain('/views-off-next');
	expect(paths).toContain('/views-off-prefetch');
	expect(asked.filter((a) => a.method === 'POST').length).toBeGreaterThan(0);
	for (const a of asked) expect(a.view, `${a.method} ${a.path}`).toBeNull();
});
