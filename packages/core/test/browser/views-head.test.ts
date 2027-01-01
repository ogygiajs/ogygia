// THE HEAD'S VIEW IS THE ONE THE RUNTIME GOES ON WITH (runtime/view-id.ts `view_id`), with views on:
// the holes the page's head starts before the runtime is in (../../src/early-holes.ts) carry a view
// id the head minted, and the runtime, which has minted none yet, takes it. Own file: once any test
// of a page asks for the view, the runtime has one, as it does after its boot on a real page
// (test/browser/views.test.ts has the rest of the view's fetches).
import { afterAll, expect, test } from 'vitest';
import { lifeOf, scope } from '@ogygia/machine';

const VIEW = 'x-ogygia-view';
(globalThis as { __OGYGIA_VIEWS__?: boolean }).__OGYGIA_VIEWS__ = true;

/** Each request the page made, with the view id it carried (`null`: none). */
const asked: Array<{ path: string; method: string; view: string | null }> = [];
const real_fetch = window.fetch;
window.fetch = async (input, init) => {
	const request = new Request(input, init);
	const url = new URL(request.url);
	asked.push({ path: url.pathname, method: request.method, view: request.headers.get(VIEW) });
	return new Response('<p>hole</p>', { status: 200, headers: { 'content-type': 'text/html' } });
};

// (each module reads `__OGYGIA_VIEWS__` as it loads, so all of them load after it is set)
const { link_boot } = await import('../../src/runtime/boot-link.ts');
const { init, view_link } = await import('../../src/runtime/lazy-link.ts');
const { start_hole } = await import('../../src/runtime/hole-fetch.ts');
const { early_holes_head } = await import('../../src/early-holes-head.ts');
const { adopt_early_holes } = await import('../../src/runtime/early-holes.ts');
const { _reset } = await import('../_frames.ts');
init(link_boot());

const ep = (sig: string) => `/__ogygia__?id=bbbbbbbbbbbb&props=${sig}&exp=9999999999&sig=${sig}`;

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

afterAll(() => {
	window.fetch = real_fetch;
	_reset();
});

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
