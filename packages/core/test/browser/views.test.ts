// THE VIEW ID ON THE FETCHES THE RUNTIME MAKES (runtime/view-id.ts, flags spec §2.6), in a build where
// a plugin turned views on (`__OGYGIA_VIEWS__`): a hole's fetch and a batch carry the view shown now,
// a router navigation is a new view, and a prefetch is a guess at a view of its own. The holes the
// page's head starts before the runtime is in (../../src/early-holes.ts) carry the view the runtime
// then goes on with. test/browser/views-off.test.ts is the same page with views off.
import { afterAll, beforeEach, expect, test, vi } from 'vitest';
import { lifeOf, scope } from '@ogygia/machine';

const VIEW = 'x-ogygia-view';
(globalThis as { __OGYGIA_VIEWS__?: boolean }).__OGYGIA_VIEWS__ = true;

/** Each request the page made, with the view id it carried (`null`: none). */
const asked: Array<{ path: string; method: string; view: string | null }> = [];
let pages: Record<string, string> = {};
/** While true, each request fails in the network. */
let failing = false;
const real_fetch = window.fetch;
window.fetch = async (input, init) => {
	const request = new Request(input, init);
	const url = new URL(request.url);
	asked.push({ path: url.pathname, method: request.method, view: request.headers.get(VIEW) });
	if (failing) {
		// (a network that fails a moment later, as a dropped connection does)
		await new Promise((r) => setTimeout(r, 20));
		throw new TypeError('Failed to fetch');
	}
	const page = pages[url.pathname];
	if (page !== undefined)
		return new Response(
			`<!doctype html><html><head><meta name="ogygia-router" content="plain"><meta name="ogygia-csr" content="false"></head><body>${page}</body></html>`,
			{ status: 200, headers: { 'content-type': 'text/html' } }
		);
	return new Response('<p>hole</p>', { status: 200, headers: { 'content-type': 'text/html' } });
};

// (each module reads `__OGYGIA_VIEWS__` as it loads, so all of them load after it is set)
const { link_boot } = await import('../../src/runtime/boot-link.ts');
const { init, view_link } = await import('../../src/runtime/lazy-link.ts');
const { start_hole } = await import('../../src/runtime/hole-fetch.ts');
const { streamFrames } = await import('../../src/runtime/frame-nav.ts');
const { early_holes_head } = await import('../../src/early-holes-head.ts');
const { adopt_early_holes } = await import('../../src/runtime/early-holes.ts');
const { _reset, ensure } = await import('../_frames.ts');
const { frameAddress } = await import('../../src/frame.ts');
init(link_boot());
const nav = await import('../../src/runtime/router-nav.ts');
const { SpaRouter } = await import('../../src/runtime/router.ts');
const { prepare_spa_document } = await import('../../src/runtime/seeds.ts');
const { runtime_session } = await import('../../src/runtime/session.ts');

const home = location.href;
const ep = (sig: string) => `/__ogygia__?id=bbbbbbbbbbbb&props=${sig}&exp=9999999999&sig=${sig}`;
const views_of = (path: string) => asked.filter((a) => a.path === path).map((a) => a.view);

/** What the head does during the parse: the tags the server writes, each run as the parser would. */
function start_early(endpoints: string[]) {
	const parsed = new DOMParser().parseFromString(
		`<head>${early_holes_head(endpoints)}</head>`,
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
}

let r: InstanceType<typeof SpaRouter>;
beforeEach(() => {
	asked.length = 0;
	pages = {};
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

async function go(path: string) {
	pages[path] = `<p>${path}</p>`;
	await r.navigate(new URL(path, location.href));
	await expect.poll(() => r.nav.now.kind, { timeout: 5_000 }).toBe('idle');
}

// (first in the file: the head's view is the one the runtime starts with)
test('the holes the head starts carry the view the runtime then goes on with', async () => {
	start_early([ep('e1'), ep('e2'), ep('e3')]);
	const visit = scope();
	adopt_early_holes(lifeOf(visit));
	await expect.poll(() => asked.length).toBeGreaterThan(0);
	const view = view_link().id();
	expect(view).toMatch(/^[\w-]{22}$/);
	for (const a of asked) expect(a.view, `${a.method} ${a.path}`).toBe(view);
	await start_hole(ep('after'));
	expect(asked.at(-1)!.view).toBe(view);
	visit.close();
});

test('the view rides at the end of the boot link, past its last numbered place', async () => {
	const { L_VIEW } = await import('../../src/runtime/boot-link-index.ts');
	const link = link_boot();
	expect(link).toHaveLength(L_VIEW + 1);
	expect(link[L_VIEW]).toBe(view_link());
});

test("a hole's fetch and a batch carry the boot's view id", async () => {
	const view = view_link().id();
	await start_hole(ep('h1'));
	const visit = scope();
	await streamFrames([ep('s1'), ep('s2')], 'page', lifeOf(visit));
	visit.close();
	expect(asked.map((a) => a.method)).toEqual(['GET', 'POST']);
	for (const a of asked) expect(a.view).toBe(view);
});

test('a router navigation is a new view: its answer and the holes fetched after it carry the new id', async () => {
	const before = view_link().id();
	await start_hole(ep('n0'));
	await go('/views-next');
	const [answer] = views_of('/views-next');
	expect(answer).not.toBeNull();
	expect(answer).not.toBe(before);
	expect(view_link().id()).toBe(answer);
	await start_hole(ep('n1'));
	expect(asked.at(-1)!.view).toBe(answer);
	await go('/views-again');
	const [again] = views_of('/views-again');
	expect(new Set([before, answer, again]).size).toBe(3);
});

test('a prefetch carries a view id of its own and leaves the view shown now as it was', async () => {
	const now = view_link().id();
	await nav.fetch_page(new URL('/views-prefetch', location.href).href, undefined, 'prefetch');
	await nav.fetch_page(new URL('/views-prefetch-2', location.href).href, undefined, 'prefetch');
	const [one] = views_of('/views-prefetch');
	const [two] = views_of('/views-prefetch-2');
	expect(one).toMatch(/^[\w-]{22}$/);
	expect(new Set([now, one, two]).size).toBe(3);
	expect(view_link().id()).toBe(now);
	await start_hole(ep('p1'));
	expect(asked.at(-1)!.view).toBe(now);
});

test("a hole's fetch that fails in the network carries the view, and its failure is its caller's", async () => {
	failing = true;
	try {
		await expect(start_hole(ep('f1'))).rejects.toThrow('Failed to fetch');
	} finally {
		failing = false;
	}
	expect(asked.at(-1)!.view).toBe(view_link().id());
});

test('a hole the head starts whose request fails hands that failure to the hole that joins it', async () => {
	failing = true;
	const visit = scope();
	try {
		start_early([ep('f2')]);
		adopt_early_holes(lifeOf(visit));
		const own = vi.fn(async () => 'own');
		const err = await ensure(frameAddress(ep('f2')), own).catch((e: unknown) => e);
		expect(String(err)).toMatch(/Failed to fetch/);
		expect(own).not.toHaveBeenCalled();
	} finally {
		failing = false;
		visit.close();
	}
});
