// A HOLE INSIDE A LAKE THAT REPAINTS (remount="cache" | "swr"): the lake's kept copy is server HTML,
// and a hole that had its answer shows that answer in the copy, whether the answer came before or
// after the copy was taken. A remount paints it at once, even after the frame store let the frame go.
import { afterEach, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';
import { hold, lake_state, release } from '../../src/runtime/lakes.ts';

const real_fetch = window.fetch;
/** Fetches a test left hanging, failed at its end so none holds a download slot into the next. */
const hung: ((e: Error) => void)[] = [];
afterEach(() => {
	for (const fail of hung.splice(0)) fail(new TypeError('Failed to fetch'));
	window.fetch = real_fetch;
	document.body.innerHTML = '';
	_reset();
});

const html = (body: string) =>
	new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const HOLE = '[data-og-hole]';

/** A page whose hole answers `FILLED<n>` (the n-th ask) until `hang()`, and whose lake's refreshes
 *  wait in `lake_out` for the test to answer them. */
function serve(hole_id: string) {
	const state = { hole_fetches: 0, hang: false, lake_out: [] as ((r: Response) => void)[] };
	window.fetch = (input) => {
		const url = String(input instanceof Request ? input.url : input);
		if (url.includes(hole_id)) {
			state.hole_fetches++;
			if (state.hang) return new Promise<Response>((_, fail) => hung.push(fail));
			return Promise.resolve(html(`<div data-testid="hole">FILLED${state.hole_fetches}</div>`));
		}
		return new Promise<Response>((r) => state.lake_out.push(r));
	};
	return state;
}

const hole_of = (id: string) =>
	`<ogygia-region render="defer" when="load" endpoint="/__ogygia__?id=${id}&props=W3t9XQ&exp=9999999999&sig=stub" data-og-hole="${id}"><div data-fallback>loading</div></ogygia-region>`;

test("a remounted swr lake whose refresh came after its hole filled paints the hole's answer at once, after the frame store let it go", async () => {
	const s = serve('copyhole01');
	const hole = hole_of('copyhole01');
	const entry = 'lake-copy-hole-swr';
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="swr" when="load" entry="${entry}" endpoint="/__ogygia__?id=copylake01&props=W3t9XQ&exp=9999999999&sig=stub">${inner}</ogygia-region>`;
	const remount = async () => {
		document.body.innerHTML = '';
		await new Promise((r) => setTimeout(r, 50));
		const box = document.createElement('div');
		box.innerHTML = lake('');
		document.body.append(box);
		return box.firstElementChild!;
	};
	document.body.innerHTML = lake(`<p>server</p>${hole}`);
	bootDev();
	await expect
		.poll(() => document.querySelector('[data-testid="hole"]')?.textContent, { timeout: 5_000 })
		.toBe('FILLED1');
	let shown = await remount();
	await expect.poll(() => s.lake_out.length, { timeout: 5_000 }).toBe(1);
	s.lake_out[0](html(`<p>fresh</p>${hole}`));
	await expect.poll(() => shown.hasAttribute('data-revalidated'), { timeout: 5_000 }).toBe(true);
	expect(shown.querySelector(HOLE)?.textContent, 'the refresh leaves the filled hole alone').toBe(
		'FILLED1'
	);
	// a minute off the page with nothing bound: the store lets the hole's frame go
	_reset();
	s.hang = true;
	shown = await remount();
	await frames();
	expect(shown.querySelector('p')?.textContent, "the remount paints the refresh's answer").toBe(
		'fresh'
	);
	expect(
		shown.querySelector(HOLE)?.textContent,
		"the remount paints the hole's answer, not its fallback"
	).toBe('FILLED1');
});

test("a hosted cache lake whose hole filled before its host woke paints the hole's answer when it remounts", async () => {
	const s = serve('copyhole02');
	const entry = 'lake-copy-hole-hosted';
	// the host never wakes on its own (below the fold); the test plays its hydrate with hold/release
	document.body.innerHTML = `<div style="height:20000px"></div><ogygia-region wake="visible" entry="/never-loaded-host.js" data-host><ogygia-region wake="none" remount="cache" entry="${entry}"><p>server</p>${hole_of('copyhole02')}</ogygia-region></ogygia-region>`;
	bootDev();
	await expect
		.poll(() => document.querySelector('[data-testid="hole"]')?.textContent, { timeout: 5_000 })
		.toBe('FILLED1');
	const host = document.querySelector('[data-host]')!;
	release(host, hold(host));
	_reset();
	s.hang = true;
	document.body.innerHTML = '';
	await new Promise((r) => setTimeout(r, 50));
	const box = document.createElement('div');
	box.innerHTML = `<ogygia-region wake="none" remount="cache" entry="${entry}"></ogygia-region>`;
	document.body.append(box);
	await frames();
	expect(
		box.querySelector(HOLE)?.textContent,
		"the remount paints the hole's answer, not its fallback"
	).toBe('FILLED1');
});

/** The lake's kept copy, in a detached element to query. */
const copy_of = (entry: string): HTMLElement => {
	const box = document.createElement('div');
	box.append(lake_state.lake_cache.peek(entry)!.frag.cloneNode(true));
	return box;
};

test("a hole inside a lake inside a lake puts its answer into both lakes' copies", async () => {
	serve('copyhole03');
	document.body.innerHTML = `<ogygia-region wake="none" remount="cache" entry="lake-copy-outer"><p>outer</p><ogygia-region wake="none" remount="cache" entry="lake-copy-inner">${hole_of('copyhole03')}</ogygia-region></ogygia-region>`;
	bootDev();
	await expect
		.poll(() => document.querySelector('[data-testid="hole"]')?.textContent, { timeout: 5_000 })
		.toBe('FILLED1');
	expect(copy_of('lake-copy-inner').querySelector(HOLE)?.textContent, 'the inner copy').toBe(
		'FILLED1'
	);
	expect(copy_of('lake-copy-outer').querySelector(HOLE)?.textContent, 'the outer copy').toBe(
		'FILLED1'
	);
});

test("a hole a lake's refresh drops is not in its copy", async () => {
	const s = serve('copyhole04');
	const entry = 'lake-copy-dropped';
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="swr" when="load" entry="${entry}" endpoint="/__ogygia__?id=copylake04&props=W3t9XQ&exp=9999999999&sig=stub">${inner}</ogygia-region>`;
	document.body.innerHTML = lake(`<p>server</p>${hole_of('copyhole04')}`);
	bootDev();
	await expect
		.poll(() => document.querySelector('[data-testid="hole"]')?.textContent, { timeout: 5_000 })
		.toBe('FILLED1');
	document.body.innerHTML = '';
	await new Promise((r) => setTimeout(r, 50));
	const box = document.createElement('div');
	box.innerHTML = lake('');
	document.body.append(box);
	await expect.poll(() => s.lake_out.length, { timeout: 5_000 }).toBe(1);
	s.lake_out[0](html('<p>fresh</p>'));
	await expect
		.poll(() => box.firstElementChild!.hasAttribute('data-revalidated'), { timeout: 5_000 })
		.toBe(true);
	const copy = copy_of(entry);
	expect(copy.querySelector('p')?.textContent, "the copy is the refresh's answer").toBe('fresh');
	expect(copy.querySelector(HOLE), 'the dropped hole is not in the copy').toBeNull();
});
