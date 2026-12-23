// A HOLE INSIDE A LAKE THAT REPAINTS (remount="cache" | "swr"): the lake's kept copy is server HTML,
// and a hole that had its answer shows that answer in the copy, whether the answer came before or
// after the copy was taken. A remount paints it at once, even after the frame store let the frame go.
import { afterEach, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';
import { hold, release } from '../../src/runtime/lakes.ts';

const real_fetch = window.fetch;
afterEach(() => {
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
			if (state.hang) return new Promise<Response>(() => {});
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
