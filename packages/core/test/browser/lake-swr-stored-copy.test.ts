// A STORED PAGE'S SWR LAKE: the page came from a page store, so the lake shows the stored copy and
// refreshes it at once. An island inside that copy can wake before the refresh lands. The copy the
// runtime keeps for the lake's next remount is the refresh's server HTML, never the live lake with
// an island awake in it (#3115).
import { afterEach, expect, inject, test } from 'vitest';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';
import { hold, lake_state, release } from '../../src/runtime/lakes.ts';

const real_fetch = window.fetch;
afterEach(() => {
	window.fetch = real_fetch;
	document.body.innerHTML = '';
	document.head.querySelector('meta[name="ogygia-stored"]')?.remove();
	_reset();
});

/** The Counter island as a page carries it (shell + props sidecar), `start: 3`. */
const island = () => from_b64(inject('counter_ssr_b64'));
/** The same island as a refresh answers it, `start: n`. */
const answered = (n: number) =>
	island().replace('[{"start":1},3]', `[{"start":1},${n}]`).replace('>3<', `>${n}<`);
const fresh = () => answered(7);
const ENDPOINT = '/__ogygia__?id=lakeswr00002&props=W3t9XQ&exp=9999999999&sig=stub';
const ISLAND = 'ogygia-region[entry$="Counter.svelte"]';
const COUNT = '[data-testid="count"]';
/** The page came from a page store. */
const stored = () => {
	const meta = document.createElement('meta');
	meta.name = 'ogygia-stored';
	document.head.append(meta);
};
/** The lake's kept copy, in a detached element to query, or `null` when it keeps none. */
const copy_of = (entry: string): HTMLElement | null => {
	const kept = lake_state.lake_cache.peek(entry);
	if (!kept) return null;
	const box = document.createElement('div');
	box.append(kept.frag.cloneNode(true));
	return box;
};
const lake = (inner: string, entry: string) =>
	`<ogygia-region wake="none" remount="swr" when="load" entry="${entry}" endpoint="${ENDPOINT}">${inner}</ogygia-region>`;

test("a stored page's swr lake keeps the refresh's server HTML as its copy, not the island that woke on the stored one", async () => {
	expect(fresh(), 'the refresh carries other props').not.toBe(island());
	const out: ((r: Response) => void)[] = [];
	window.fetch = () => new Promise<Response>((resolve) => out.push(resolve));
	const said: string[] = [];
	const real_warn = console.warn;
	const real_error = console.error;
	console.warn = (...args: unknown[]) => said.push(args.map(String).join(' '));
	console.error = (...args: unknown[]) => said.push(args.map(String).join(' '));
	try {
		const meta = document.createElement('meta');
		meta.name = 'ogygia-stored';
		document.head.append(meta);
		const entry = 'lake-swr-stored-copy';
		document.body.innerHTML = lake(island(), entry);
		bootDev();
		const page = document.querySelector('ogygia-region')!;
		await expect.poll(() => out.length, { timeout: 5_000 }).toBe(1);
		const inner = page.querySelector(ISLAND)!;
		await expect
			.poll(() => inner.hasAttribute('data-hydrated'), {
				timeout: 5_000,
				message: 'the island wakes on the stored copy while the refresh is in flight'
			})
			.toBe(true);
		out[0](new Response(fresh(), { status: 200, headers: { 'content-type': 'text/html' } }));
		await expect.poll(() => page.hasAttribute('data-revalidated'), { timeout: 5_000 }).toBe(true);
		expect(page.querySelector(ISLAND), 'the refresh morphs the awake island in place').toBe(inner);
		expect(
			page.querySelector(COUNT)?.textContent,
			'the island that woke on the stored copy keeps its props and state'
		).toBe('3');

		const kept = lake_state.lake_cache.peek(entry);
		const copy = document.createElement('div');
		copy.append(kept!.frag.cloneNode(true));
		const kept_island = copy.querySelector(ISLAND)!;
		expect(kept_island, 'the kept copy has the island').not.toBeNull();
		expect(
			kept_island.hasAttribute('data-hydrated'),
			'the kept copy is server HTML, not an island that woke'
		).toBe(false);
		expect(copy.querySelector(COUNT)?.textContent, "the kept copy is the refresh's answer").toBe(
			'7'
		);

		// the host's `{#if}` drops the lake and puts it back vacant: it repaints from the kept copy
		document.body.innerHTML = '';
		await new Promise((r) => setTimeout(r, 50));
		const box = document.createElement('div');
		box.innerHTML = lake('', entry);
		document.body.append(box);
		const remounted = box.querySelector('ogygia-region')!;
		await expect.poll(() => out.length, { timeout: 5_000 }).toBe(2);
		expect(
			remounted.querySelector(COUNT)?.textContent,
			"the remount paints the copy, the first refresh's answer, before its own refresh lands"
		).toBe('7');
		out[1](new Response(answered(9), { status: 200, headers: { 'content-type': 'text/html' } }));
		const again = remounted.querySelector(ISLAND)!;
		await expect
			.poll(() => again.hasAttribute('data-hydrated'), {
				timeout: 5_000,
				message: 'the island in the repainted copy wakes'
			})
			.toBe(true);
		expect(
			said.filter((s) => /hydration_failed|hydration_discarded/.test(s)),
			'the repainted copy hydrates as server HTML'
		).toEqual([]);
	} finally {
		console.warn = real_warn;
		console.error = real_error;
	}
});

test("a stored page's swr lake whose refresh answers keepFallback() after its island woke keeps its server markup as its copy", async () => {
	const out: ((r: Response) => void)[] = [];
	window.fetch = () => new Promise<Response>((resolve) => out.push(resolve));
	stored();
	const entry = 'lake-swr-stored-kept';
	document.body.innerHTML = lake(island(), entry);
	bootDev();
	const page = document.querySelector('ogygia-region')!;
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(1);
	const inner = page.querySelector(ISLAND)!;
	await expect.poll(() => inner.hasAttribute('data-hydrated'), { timeout: 5_000 }).toBe(true);
	out[0](new Response(null, { status: 204 }));
	await expect.poll(() => page.hasAttribute('data-og-kept'), { timeout: 5_000 }).toBe(true);
	const copy = copy_of(entry);
	expect(copy?.querySelector(ISLAND), 'the lake keeps a copy with its island').toBeTruthy();
	expect(
		copy!.querySelector(ISLAND)!.hasAttribute('data-hydrated'),
		'the kept copy is the markup the lake connected with, not the island that woke'
	).toBe(false);
});

test.each([
	['answers keepFallback()', 204],
	['fails for good', 500]
] as const)(
	"a stored page's swr lake inside a sleeping host, whose refresh %s, keeps its server markup as its copy when the host wakes",
	async (_, status) => {
		const out: ((r: Response) => void)[] = [];
		window.fetch = () => new Promise<Response>((resolve) => out.push(resolve));
		stored();
		const entry = `lake-swr-stored-hosted-${status}`;
		// the host never wakes on its own (below the fold); the test plays its hydrate with hold/release
		document.body.innerHTML = `<div style="height:20000px"></div><ogygia-region wake="visible" entry="/never-loaded-host.js" data-host>${lake(island(), entry)}</ogygia-region>`;
		bootDev();
		await expect.poll(() => out.length, { timeout: 5_000 }).toBe(1);
		const inner = document.querySelector(`[entry="${entry}"] ${ISLAND}`)!;
		// every try answers `status` (a 500 is tried again until the tries run out)
		const answered = new Set<number>();
		await expect
			.poll(
				() => {
					out.forEach((reply, i) => {
						if (answered.has(i)) return;
						answered.add(i);
						reply(new Response(status === 204 ? null : '', { status }));
					});
					return inner.hasAttribute('data-hydrated');
				},
				{ timeout: 15_000, message: 'the island wakes once the refresh ends without an answer' }
			)
			.toBe(true);
		const host = document.querySelector('[data-host]')!;
		release(host, hold(host));
		const copy = copy_of(entry);
		expect(copy?.querySelector(ISLAND), 'the lake keeps a copy with its island').toBeTruthy();
		expect(
			copy!.querySelector(ISLAND)!.hasAttribute('data-hydrated'),
			'the kept copy is the markup the lake connected with, not the island that woke'
		).toBe(false);
	}
);
