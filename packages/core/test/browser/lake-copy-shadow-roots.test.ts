// A LAKE THAT REPAINTS (remount="cache" | "swr") KEEPS A COPY of its server HTML for its next
// remount. A host in that HTML with a declarative shadow root (<template shadowrootmode="open">)
// keeps its root in the copy and in the remount, whichever way the copy was taken: the lake's first
// markup, its refresh's answer, or a hole's answer inside it (#3134).
import { afterEach, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';

const real_fetch = window.fetch;
/** Fetches a test left hanging, failed at its end so none holds a download slot into the next. */
const hung: ((e: Error) => void)[] = [];
afterEach(() => {
	for (const fail of hung.splice(0)) fail(new TypeError('Failed to fetch'));
	window.fetch = real_fetch;
	document.body.innerHTML = '';
	document.head.querySelector('meta[name="ogygia-stored"]')?.remove();
	_reset();
});

const html = (body: string) =>
	new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const HOST =
	'<x-card><template shadowrootmode="open"><p class="s">shadow</p></template>light</x-card>';
const SHADOW = '<p class="s">shadow</p>';
const shadow_of = (under: ParentNode) =>
	under.querySelector('x-card')?.shadowRoot?.innerHTML ?? null;
/** Drops the lake as a host's `{#if}` would, then puts it back vacant: it paints its kept copy. */
const remount = async (lake: string): Promise<Element> => {
	document.body.innerHTML = '';
	await new Promise((r) => setTimeout(r, 50));
	const box = document.createElement('div');
	box.innerHTML = lake;
	document.body.append(box);
	return box.firstElementChild!;
};

test("a remounted cache lake shows its first markup's declarative shadow root", async () => {
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="cache" entry="lake-shadow-first">${inner}</ogygia-region>`;
	document.body.setHTMLUnsafe(lake(HOST));
	bootDev();
	expect(shadow_of(document.body), 'the page parsed the declarative root').toBe(SHADOW);
	const shown = await remount(lake(''));
	await frames();
	expect(shown.querySelector('x-card'), 'the remount paints the kept copy').not.toBeNull();
	expect(shadow_of(shown), 'the copy keeps the host’s shadow root').toBe(SHADOW);
});

test("a remounted swr lake shows the declarative shadow root of its refresh's answer", async () => {
	const out: ((r: Response) => void)[] = [];
	window.fetch = () => new Promise<Response>((resolve) => out.push(resolve));
	const meta = document.createElement('meta');
	meta.name = 'ogygia-stored';
	document.head.append(meta);
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="swr" when="load" entry="lake-shadow-answer" endpoint="/__ogygia__?id=shadowlake1&props=W3t9XQ&exp=9999999999&sig=stub">${inner}</ogygia-region>`;
	document.body.innerHTML = lake('<p>stored</p>');
	bootDev();
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(1);
	out[0](html(HOST));
	const page = document.querySelector('ogygia-region')!;
	await expect.poll(() => page.hasAttribute('data-revalidated'), { timeout: 5_000 }).toBe(true);
	expect(shadow_of(page), 'the live lake has the answer’s shadow root').toBe(SHADOW);
	const shown = await remount(lake(''));
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(2);
	expect(
		shadow_of(shown),
		'the remount paints the copy with its shadow root before its own refresh lands'
	).toBe(SHADOW);
});

test("a remounted cache lake shows the declarative shadow root of a hole's answer inside it", async () => {
	let hang = false;
	window.fetch = () =>
		hang ? new Promise<Response>((_, fail) => hung.push(fail)) : Promise.resolve(html(HOST));
	const lake = (inner: string) =>
		`<ogygia-region wake="none" remount="cache" entry="lake-shadow-hole">${inner}</ogygia-region>`;
	document.body.innerHTML = lake(
		'<p>server</p><ogygia-region render="defer" when="load" endpoint="/__ogygia__?id=shadowhole1&props=W3t9XQ&exp=9999999999&sig=stub" data-og-hole="shadowhole1"><div data-fallback>loading</div></ogygia-region>'
	);
	bootDev();
	await expect.poll(() => shadow_of(document.body), { timeout: 5_000 }).toBe(SHADOW);
	// the store lets the hole's frame go, so the remount shows only what the copy holds
	_reset();
	hang = true;
	const shown = await remount(lake(''));
	await frames();
	expect(shown.querySelector('x-card'), "the remount paints the hole's answer").not.toBeNull();
	expect(shadow_of(shown), 'the copy keeps the shadow root of the hole’s answer').toBe(SHADOW);
});
