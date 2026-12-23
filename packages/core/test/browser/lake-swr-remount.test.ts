// A SWR LAKE REMOUNTED VACANT (its host's `{#if}` came back, a navigation back): the lake repaints
// from the copy the runtime kept of it, then refreshes from its endpoint. The lake settles on that copy
// as it shows it, so the islands inside wake at once, whether the refresh is in flight, backing off
// or waiting for the network (#3105); the refresh, when it lands, morphs them in place — the same
// nodes, so nothing wakes them twice.
import { afterEach, expect, inject, test } from 'vitest';
import { from_b64 } from './b64.ts';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset, stamp } from '../../src/runtime/frame-store.ts';
import { write } from '../_frames.ts';
import { frameAddress } from '../../src/frame.ts';
import { KEEP_FALLBACK_HTML } from '../../src/keep-fallback-marker.ts';
import { lake_state } from '../../src/runtime/lakes.ts';

const real_fetch = window.fetch;
afterEach(() => {
	window.fetch = real_fetch;
	document.body.innerHTML = '';
	_reset();
});

/** The Counter island as a page carries it (shell + props sidecar). */
const island = () => from_b64(inject('counter_ssr_b64'));
const ENDPOINT = '/__ogygia__?id=lakeswr00001&props=W3t9XQ&exp=9999999999&sig=stub';
const lake = (inner: string) =>
	`<ogygia-region wake="none" remount="swr" when="load" entry="lake-swr-remount" endpoint="${ENDPOINT}">${inner}</ogygia-region>`;
const ISLAND = 'ogygia-region[entry$="Counter.svelte"]';

test('the islands inside a remounted swr lake wake once its refresh lands', async () => {
	const calls: string[] = [];
	window.fetch = async (input) => {
		calls.push(String(input));
		return new Response(island(), { status: 200, headers: { 'content-type': 'text/html' } });
	};
	// first mount: the server's lake, its island wakes, the runtime keeps a copy of the lake
	document.body.innerHTML = lake(island());
	bootDev();
	await expect
		.poll(() => document.querySelector(`${ISLAND}[data-hydrated]`) !== null, { timeout: 5_000 })
		.toBe(true);
	document.body.innerHTML = '';
	await new Promise((r) => setTimeout(r, 50));
	// the remount: the lake comes back EMPTY (a lake is server HTML, the client has none to render)
	const box = document.createElement('div');
	box.innerHTML = lake('');
	document.body.append(box);
	const remounted = box.querySelector('ogygia-region')!;
	await expect.poll(() => calls.length, { timeout: 5_000 }).toBe(1);
	await expect
		.poll(() => remounted.hasAttribute('data-revalidated'), { timeout: 5_000 })
		.toBe(true);
	const inner = remounted.querySelector(ISLAND)!;
	expect(inner, 'the remounted lake shows its island').not.toBeNull();
	await expect
		.poll(() => inner.hasAttribute('data-hydrated'), {
			timeout: 5_000,
			message: 'the island inside woke once the refresh settled the lake'
		})
		.toBe(true);
});

test.each([
	['(min-width: 1px)', 1],
	['(max-width: 1px)', 0]
] as const)(
	'a remounted swr lake on the media query %s refreshes only while it matches',
	async (when, fetches) => {
		const entry = `lake-swr-media-${fetches}`;
		const calls: string[] = [];
		window.fetch = async (input) => {
			calls.push(String(input));
			return new Response('<p>fresh</p>', {
				status: 200,
				headers: { 'content-type': 'text/html' }
			});
		};
		const media_lake = (inner: string) =>
			`<ogygia-region wake="none" remount="swr" when="${when}" entry="${entry}" endpoint="${ENDPOINT}">${inner}</ogygia-region>`;
		document.body.innerHTML = media_lake('<p>server</p>');
		bootDev();
		await new Promise((r) => setTimeout(r, 50));
		document.body.innerHTML = '';
		await new Promise((r) => setTimeout(r, 50));
		const box = document.createElement('div');
		box.innerHTML = media_lake('');
		document.body.append(box);
		await new Promise((r) => setTimeout(r, 300));
		expect(calls, `fetches on ${when}`).toHaveLength(fetches);
		expect(box.querySelector('ogygia-region')!.textContent, 'the kept copy is painted').toContain(
			fetches ? 'fresh' : 'server'
		);
	}
);

test('a remounted swr lake whose refresh fails after its address answered keepFallback() settles', async () => {
	const out: ((r: Response) => void)[] = [];
	window.fetch = () => new Promise<Response>((resolve) => out.push(resolve));
	const kept_lake = (inner: string) =>
		`<ogygia-region wake="none" remount="swr" when="load" entry="lake-swr-kept" endpoint="${ENDPOINT}">${inner}</ogygia-region>`;
	document.body.innerHTML = kept_lake('<p>server</p>');
	bootDev();
	await new Promise((r) => setTimeout(r, 50));
	document.body.innerHTML = '';
	await new Promise((r) => setTimeout(r, 50));
	const box = document.createElement('div');
	box.innerHTML = kept_lake('');
	document.body.append(box);
	const remounted = box.querySelector('ogygia-region')!;
	await expect.poll(() => out.length, { timeout: 5_000 }).toBe(1);
	write({ a: frameAddress(ENDPOINT), v: stamp(), html: KEEP_FALLBACK_HTML });
	await expect.poll(() => remounted.hasAttribute('data-og-kept'), { timeout: 5_000 }).toBe(true);
	out[0](new Response('', { status: 500 }));
	await expect
		.poll(() => lake_state.lake_settled(remounted), {
			timeout: 5_000,
			message: 'no retry follows, so the lake settles on what it shows'
		})
		.toBe(true);
});

test('the islands inside a remounted swr lake wake when its refresh answers keepFallback()', async () => {
	const calls: string[] = [];
	window.fetch = async (input) => {
		calls.push(String(input));
		return new Response(null, { status: 204 });
	};
	document.body.innerHTML = lake(island());
	bootDev();
	await expect
		.poll(() => document.querySelector(`${ISLAND}[data-hydrated]`) !== null, { timeout: 5_000 })
		.toBe(true);
	document.body.innerHTML = '';
	await new Promise((r) => setTimeout(r, 50));
	const box = document.createElement('div');
	box.innerHTML = lake('');
	document.body.append(box);
	const remounted = box.querySelector('ogygia-region')!;
	await expect.poll(() => calls.length, { timeout: 5_000 }).toBe(1);
	await expect.poll(() => remounted.hasAttribute('data-og-kept'), { timeout: 5_000 }).toBe(true);
	expect(lake_state.lake_settled(remounted), 'the kept copy is what the lake shows').toBe(true);
	const inner = remounted.querySelector(ISLAND)!;
	expect(inner, 'the remounted lake shows its kept island').not.toBeNull();
	await expect
		.poll(() => inner.hasAttribute('data-hydrated'), {
			timeout: 5_000,
			message: 'the island inside woke once the kept answer settled the lake'
		})
		.toBe(true);
});

test('the islands inside a remounted swr lake wake when its refresh cannot be asked', async () => {
	const calls: string[] = [];
	window.fetch = async (input) => {
		calls.push(String(input));
		return new Response(island(), { status: 200, headers: { 'content-type': 'text/html' } });
	};
	const foreign = `https://elsewhere.example${ENDPOINT}`;
	const foreign_lake = (inner: string) =>
		`<ogygia-region wake="none" remount="swr" when="load" entry="lake-swr-foreign" endpoint="${foreign}">${inner}</ogygia-region>`;
	document.body.innerHTML = foreign_lake(island());
	bootDev();
	await expect
		.poll(() => document.querySelector(`${ISLAND}[data-hydrated]`) !== null, { timeout: 5_000 })
		.toBe(true);
	document.body.innerHTML = '';
	await new Promise((r) => setTimeout(r, 50));
	const box = document.createElement('div');
	box.innerHTML = foreign_lake('');
	document.body.append(box);
	const remounted = box.querySelector('ogygia-region')!;
	const inner = remounted.querySelector(ISLAND)!;
	expect(inner, 'the remounted lake shows its kept island').not.toBeNull();
	await expect
		.poll(() => inner.hasAttribute('data-hydrated'), {
			timeout: 5_000,
			message: 'an endpoint off the page origin is never asked, so the lake settles on its copy'
		})
		.toBe(true);
	expect(lake_state.lake_settled(remounted)).toBe(true);
	expect(calls, 'nothing is fetched from another origin').toHaveLength(0);
});

/** Counts the times the runtime connects `el` again from now on (a second wake). */
function count_reconnects(el: Element): { n: number } {
	const seen = { n: 0 };
	const proto = Object.getPrototypeOf(el) as { connectedCallback: (this: Element) => void };
	Object.defineProperty(el, 'connectedCallback', {
		configurable: true,
		value(this: Element) {
			seen.n++;
			return proto.connectedCallback.call(this);
		}
	});
	return seen;
}

/** First mount, then the host's `{#if}` drops the lake and puts it back vacant. */
async function remount_lake(): Promise<Element> {
	document.body.innerHTML = lake(island());
	bootDev();
	await expect
		.poll(() => document.querySelector(`${ISLAND}[data-hydrated]`) !== null, { timeout: 5_000 })
		.toBe(true);
	document.body.innerHTML = '';
	await new Promise((r) => setTimeout(r, 50));
	const box = document.createElement('div');
	box.innerHTML = lake('');
	document.body.append(box);
	return box.querySelector('ogygia-region')!;
}

test('offline, the islands inside a remounted swr lake wake on its copy, once, and its refresh lands when the browser is back', async () => {
	let online = true;
	Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
	try {
		let calls = 0;
		window.fetch = async () => {
			calls++;
			if (!online) throw new TypeError('Failed to fetch');
			return new Response(`${island()}<p data-fresh>fresh</p>`, {
				status: 200,
				headers: { 'content-type': 'text/html' }
			});
		};
		online = false;
		const remounted = await remount_lake();
		await expect.poll(() => calls, { timeout: 5_000 }).toBe(1);
		const inner = remounted.querySelector(ISLAND)!;
		expect(inner, 'the remounted lake shows its copy').not.toBeNull();
		await expect
			.poll(() => inner.hasAttribute('data-hydrated'), {
				timeout: 2_000,
				message: 'the island inside the copy woke while the refresh waits for the network'
			})
			.toBe(true);
		const again = count_reconnects(inner);
		online = true;
		window.dispatchEvent(new Event('online'));
		await expect
			.poll(() => remounted.querySelector('[data-fresh]') !== null, {
				timeout: 5_000,
				message: 'the refresh lands once the browser is back online'
			})
			.toBe(true);
		expect(remounted.querySelector(ISLAND), 'the refresh morphs the island in place').toBe(inner);
		expect(inner.hasAttribute('data-hydrated'), 'the island stays awake').toBe(true);
		expect(again.n, 'the refresh wakes nothing a second time').toBe(0);
	} finally {
		delete (navigator as unknown as Record<string, unknown>).onLine;
	}
});

test('the islands inside a remounted swr lake wake on its copy while its refresh backs off, and once, when it gives up', async () => {
	let calls = 0;
	let open_gate!: () => void;
	const gate = new Promise<void>((r) => (open_gate = r));
	window.fetch = async () => {
		// (the tries after the first wait here, so the refresh is still trying while the test looks)
		if (calls++ > 0) await gate;
		throw new TypeError('Failed to fetch');
	};
	const remounted = await remount_lake();
	await expect.poll(() => calls, { timeout: 5_000 }).toBe(1);
	const inner = remounted.querySelector(ISLAND)!;
	expect(inner, 'the remounted lake shows its copy').not.toBeNull();
	await expect
		.poll(() => inner.hasAttribute('data-hydrated'), {
			timeout: 5_000,
			message: 'the island inside the copy woke while the refresh is still trying'
		})
		.toBe(true);
	expect(calls, 'the refresh has tries left').toBeLessThan(3);
	const again = count_reconnects(inner);
	open_gate();
	await expect
		.poll(() => calls, { timeout: 10_000, message: 'the refresh runs out of tries' })
		.toBe(3);
	await new Promise((r) => setTimeout(r, 200));
	expect(lake_state.lake_settled(remounted)).toBe(true);
	expect(again.n, 'giving up wakes nothing a second time').toBe(0);
});
