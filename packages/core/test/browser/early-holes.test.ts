// A HOLE THAT LOADS AT ONCE IS ASKED FOR ONCE (#404). The page's head starts each `load` hole's
// request during the parse (early-holes.ts: one data block, one constant script), and the runtime
// takes that request over as the address's one flight in the frame store: the hole's own wake joins
// it, a batch leaves it out, and one nobody joins goes with the page's visit.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lifeOf } from '@ogygia/machine';
import { scope } from '@ogygia/machine';
import { early_holes_head } from '../../src/early-holes-head.ts';
import { CLOCK_SKEW_SEC } from '../../src/batches.ts';
import { adopt_early_holes } from '../../src/runtime/early-holes.ts';
import { batch_times, join_batch, send_batches } from '../../src/runtime/frame-nav.ts';
import { hear, hear_none } from '../_hooks.ts';
import { joins_batch } from '../../src/runtime/region-endpoint-url.ts';
import { _reset, ensure, peek } from '../_frames.ts';
import { frameAddress } from '../../src/frame.ts';
import { build_parcel, done_parcel } from '../../src/server/stream-regions.ts';

const ep = (sig: string) => `./__ogygia__?id=bbbbbbbbbbbb&props=${sig}&exp=9999999999&sig=${sig}`;

/** What the head does during the parse: the tags the server writes, each run as the parser would
 *  (a script element inserted with its text runs it; one parsed from markup would not). */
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

/** The network: each GET answers its own `sig`, a POST (a batch) answers nothing. */
function stub_network() {
	const asked: { url: string; method: string }[] = [];
	const cancelled: string[] = [];
	vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
		const url = String(input instanceof Request ? input.url : input);
		asked.push({ url, method: init?.method ?? 'GET' });
		const sig = new URL(url, location.href).searchParams.get('sig');
		// (a network that hears its request's signal, as the browser's does)
		await new Promise<void>((resolve, reject) => {
			const t = setTimeout(resolve, 20);
			init?.signal?.addEventListener('abort', () => {
				clearTimeout(t);
				cancelled.push(sig ?? '');
				reject(init.signal!.reason);
			});
		});
		if (init?.method === 'POST') return new Response(done_parcel(), { status: 200 });
		return new Response(`<p>${sig}</p>`, {
			status: 200,
			headers: { 'content-type': 'text/html' }
		});
	});
	return { asked, cancelled };
}

afterEach(() => {
	vi.restoreAllMocks();
	_reset();
});

describe('a hole the page started early', () => {
	it('is the flight at its address: its wake joins it, nothing asks again', async () => {
		const { asked } = stub_network();
		start_early([ep('e1')]);
		const visit = scope();
		adopt_early_holes(lifeOf(visit));
		const own = vi.fn(async () => 'own');
		expect(await ensure(frameAddress(ep('e1')), own)).toBe('<p>e1</p>');
		expect(own).not.toHaveBeenCalled();
		expect(asked).toHaveLength(1);
		visit.close();
	});

	it('started under a relative endpoint, matches the hole whose endpoint is root-absolute', async () => {
		const { asked } = stub_network();
		start_early([ep('r1')]);
		const visit = scope();
		adopt_early_holes(lifeOf(visit));
		const pinned = new URL(ep('r1'), location.href);
		const own = vi.fn(async () => 'own');
		expect(await ensure(frameAddress(pinned.pathname + pinned.search), own)).toBe('<p>r1</p>');
		expect(own).not.toHaveBeenCalled();
		expect(asked).toHaveLength(1);
		visit.close();
	});

	it('is left out of a batch: the other hole goes alone, no POST', async () => {
		const { asked } = stub_network();
		start_early([ep('b1')]);
		const visit = scope();
		adopt_early_holes(lifeOf(visit));
		await Promise.all([join_batch(ep('b1')), join_batch(ep('b2'))]);
		expect(asked.filter((a) => a.method === 'POST')).toEqual([]);
		visit.close();
	});

	it('is taken over once: a second adoption finds nothing to take', async () => {
		const { asked } = stub_network();
		start_early([ep('o1')]);
		const first = scope();
		const second = scope();
		adopt_early_holes(lifeOf(first));
		adopt_early_holes(lifeOf(second));
		second.close();
		expect(await ensure(frameAddress(ep('o1')), async () => 'own')).toBe('<p>o1</p>');
		expect(asked).toHaveLength(1);
		first.close();
	});

	it('that nobody joins, left before its answer lands: cancelled in the network, nothing written, nothing unhandled', async () => {
		const { cancelled } = stub_network();
		const unhandled: unknown[] = [];
		const on_unhandled = (e: PromiseRejectionEvent) => unhandled.push(e.reason);
		window.addEventListener('unhandledrejection', on_unhandled);
		try {
			start_early([ep('d1')]);
			const visit = scope();
			adopt_early_holes(lifeOf(visit));
			visit.close();
			await expect.poll(() => cancelled).toEqual(['d1']);
			await new Promise((r) => setTimeout(r, 50));
			expect(peek(frameAddress(ep('d1')))).toBeNull();
			expect(unhandled).toEqual([]);
		} finally {
			window.removeEventListener('unhandledrejection', on_unhandled);
		}
	});

	it('whose request fails before the runtime takes it over (or with no runtime at all): nothing unhandled', async () => {
		// (a plain stand-in, not a spy: a spy follows each promise it returns, which handles it)
		const real_fetch = window.fetch;
		window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
		const unhandled: unknown[] = [];
		const on_unhandled = (e: PromiseRejectionEvent) => {
			unhandled.push(e.reason);
			e.preventDefault();
		};
		window.addEventListener('unhandledrejection', on_unhandled);
		try {
			start_early([ep('f1')]);
			await new Promise((r) => setTimeout(r, 50));
			expect(unhandled).toEqual([]);
		} finally {
			window.fetch = real_fetch;
			window.removeEventListener('unhandledrejection', on_unhandled);
		}
	});

	it('a refused answer stays at its address: the hole that wakes later is refused too, and asks nothing', async () => {
		vi.spyOn(window, 'fetch').mockImplementation(
			async () => new Response('<!doctype html><html><body>sign in</body></html>', { status: 200 })
		);
		start_early([ep('x1')]);
		const visit = scope();
		adopt_early_holes(lifeOf(visit));
		await new Promise((r) => setTimeout(r, 20));
		const own = vi.fn(async () => 'own');
		const err = await ensure(frameAddress(ep('x1')), own).catch((e: unknown) => e);
		expect((err as Error)?.name).toBe('RegionAnswerRefused');
		expect(own).not.toHaveBeenCalled();
		expect(window.fetch).toHaveBeenCalledTimes(1);
		visit.close();
	});

	it('a refused answer the hole joined while it was out is not handed to it again: its next ask goes to the network (#1752)', async () => {
		vi.spyOn(window, 'fetch').mockImplementation(async () => {
			await new Promise((r) => setTimeout(r, 20));
			return new Response('', { status: 403, headers: { 'x-ogygia-deny': 'sig' } });
		});
		start_early([ep('j1')]);
		const visit = scope();
		adopt_early_holes(lifeOf(visit));
		const address = frameAddress(ep('j1'));
		const own = vi.fn(async () => '<p>own</p>');
		const heard = await ensure(address, own).catch((e: unknown) => e);
		expect((heard as Error)?.name).toBe('RegionAnswerRefused');
		expect(own).not.toHaveBeenCalled();
		expect(await ensure(address, own)).toBe('<p>own</p>');
		expect(own).toHaveBeenCalledTimes(1);
		expect(window.fetch).toHaveBeenCalledTimes(1);
		visit.close();
	});
});

/** A request as it goes on the wire: what the server sees of it. */
async function on_wire(input: RequestInfo | URL, init?: RequestInit) {
	const { signal: _, ...rest } = init ?? {};
	const r = new Request(new URL(String(input), document.baseURI), rest);
	return {
		method: r.method,
		url: r.url,
		credentials: r.credentials,
		referrer: r.referrer,
		mode: r.mode,
		cache: r.cache,
		headers: [...r.headers],
		body: await r.text()
	};
}

/** Every request, as it goes on the wire; a POST (a batch) answers each of its holes. */
function record_network() {
	const sent: Promise<Awaited<ReturnType<typeof on_wire>>>[] = [];
	vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
		sent.push(on_wire(input, init));
		await new Promise((r) => setTimeout(r, 20));
		if (init?.method !== 'POST') {
			const sig = new URL(String(input), location.href).searchParams.get('sig');
			return new Response(`<p>${sig}</p>`, { status: 200 });
		}
		const calls = JSON.parse(String(init.body)) as string[];
		const parts = calls.map((c) => {
			const sig = new URL(c, location.href).searchParams.get('sig')!;
			return build_parcel(sig, `<p>${sig}</p>`);
		});
		return new Response(`${parts.join('')}${done_parcel()}`, { status: 200 });
	});
	return { all: () => Promise.all(sent) };
}

const at = (path: string, sig: string, extra = '') =>
	`${path}?id=bbbbbbbbbbbb&props=${sig}&exp=9999999999${extra}&sig=${sig}`;

describe('the holes a page starts early, together', () => {
	it("send the server's groups: each batch as the request send_batches sends, byte for byte; the rest alone", async () => {
		const holes = [
			at('./__ogygia__', 'b1'),
			at('/elsewhere/__ogygia__', 'lone'),
			at('./__ogygia__', 'b2'),
			at('./__ogygia__', 'kept', '&ttl=60')
		];
		const head = record_network();
		start_early(holes);
		const from_head = await head.all();
		vi.restoreAllMocks();
		_reset();

		const runtime = record_network();
		const visit = scope();
		await send_batches(holes.filter(joins_batch), 'page', lifeOf(visit));
		const from_runtime = await runtime.all();
		visit.close();

		expect(from_head.filter((r) => r.method === 'POST')).toEqual(from_runtime);
		expect(from_head.map((r) => (r.method === 'POST' ? JSON.parse(r.body) : r.url))).toEqual([
			[holes[0], holes[2]],
			new URL(holes[3], document.baseURI).href,
			new URL(holes[1], document.baseURI).href
		]);
	});

	it('a batch holding a hole whose capability expired by this clock (a cached document): its holes go alone', async () => {
		const soon = Math.floor(Date.now() / 1000) + 200;
		const holes = [
			at('./__ogygia__', 'fine'),
			`./__ogygia__?id=bbbbbbbbbbbb&props=old&exp=${soon}&sig=old`
		];
		const head = record_network();
		start_early(holes);
		const from_head = await head.all();
		expect(from_head.map((r) => `${r.method} ${r.url}`)).toEqual(
			holes.map((h) => `GET ${new URL(h, document.baseURI).href}`)
		);
		expect(holes.map(joins_batch)).toEqual([true, false]);
	});

	it('the head and the runtime read a capability against one clock slack', async () => {
		const near = (by: number) =>
			`./__ogygia__?id=bbbbbbbbbbbb&props=s${by}&exp=${Math.floor(Date.now() / 1000) + CLOCK_SKEW_SEC + by}&sig=s${by}`;
		const holes = [at('./__ogygia__', 'fine'), near(-30), at('./__ogygia__', 'also'), near(30)];
		const head = record_network();
		start_early([holes[0], holes[1]]);
		const inside = await head.all();
		vi.restoreAllMocks();
		const head2 = record_network();
		start_early([holes[2], holes[3]]);
		const outside = await head2.all();
		expect(
			inside.map((r) => r.method),
			'inside the slack: alone, as the runtime sends it'
		).toEqual(['GET', 'GET']);
		expect(
			outside.map((r) => r.method),
			'past the slack: batched, as the runtime sends it'
		).toEqual(['POST']);
		expect(holes.map(joins_batch)).toEqual([true, false, true, true]);
	});

	it('a hole whose capability this clock knows expired is not asked for: the runtime asks for its renewal', async () => {
		const gone = `./__ogygia__?id=bbbbbbbbbbbb&props=gone&exp=${Math.floor(Date.now() / 1000) - CLOCK_SKEW_SEC - 60}&sig=gone`;
		const head = record_network();
		start_early([at('./__ogygia__', 'fine'), gone]);
		const sent = await head.all();
		expect(sent.map((r) => `${r.method} ${r.url}`)).toEqual([
			`GET ${new URL(at('./__ogygia__', 'fine'), document.baseURI).href}`
		]);
	});

	it('a batch the head sent is timed from when it left, not from when the runtime took it over', async () => {
		record_network();
		const t0 = performance.now();
		start_early([ep('w1'), ep('w2')]);
		const t1 = performance.now();
		await new Promise((r) => setTimeout(r, 30));
		hear({ holeAnswered: () => {} });
		const visit = scope();
		try {
			adopt_early_holes(lifeOf(visit));
			const own = vi.fn(async () => 'own');
			await Promise.all([ensure(frameAddress(ep('w1')), own), ensure(frameAddress(ep('w2')), own)]);
			const left = batch_times(ep('w1'))?.left ?? NaN;
			expect(left).toBeGreaterThanOrEqual(t0);
			expect(left).toBeLessThanOrEqual(t1);
		} finally {
			hear_none();
			visit.close();
		}
	});

	it('one call signed twice (another exp and sig) is asked for once, as the runtime asks for it', async () => {
		const call = './__ogygia__?id=bbbbbbbbbbbb&props=same';
		const holes = [
			`${call}&exp=9999999999&sig=first`,
			`${call}&exp=9999999990&sig=second`,
			at('./__ogygia__', 'other')
		];
		const head = record_network();
		start_early(holes);
		const from_head = await head.all();
		vi.restoreAllMocks();
		_reset();

		const runtime = record_network();
		const visit = scope();
		await send_batches(holes, 'page', lifeOf(visit));
		const from_runtime = await runtime.all();
		visit.close();

		expect(from_head).toEqual(from_runtime);
		expect(from_head.map((r) => JSON.parse(r.body))).toEqual([[holes[0], holes[2]]]);
	});

	it('are one batch the runtime takes over: each hole joins its part, nothing asks again', async () => {
		const net = record_network();
		start_early([ep('t1'), ep('t2')]);
		const visit = scope();
		adopt_early_holes(lifeOf(visit));
		const own = vi.fn(async () => 'own');
		expect(
			await Promise.all([ensure(frameAddress(ep('t1')), own), ensure(frameAddress(ep('t2')), own)])
		).toEqual(['<p>t1</p>', '<p>t2</p>']);
		expect(own).not.toHaveBeenCalled();
		expect((await net.all()).map((r) => r.method)).toEqual(['POST']);
		visit.close();
	});

	it('a hole the batch does not carry asks on its own', async () => {
		vi.spyOn(window, 'fetch').mockImplementation(async () => {
			await new Promise((r) => setTimeout(r, 20));
			return new Response(build_parcel('u1', '<p>u1</p>') + done_parcel(), { status: 200 });
		});
		start_early([ep('u1'), ep('u2')]);
		const visit = scope();
		adopt_early_holes(lifeOf(visit));
		const own = vi.fn(async () => '<p>own</p>');
		expect(await ensure(frameAddress(ep('u1')), own)).toBe('<p>u1</p>');
		expect(await ensure(frameAddress(ep('u2')), own)).toBe('<p>own</p>');
		expect(own).toHaveBeenCalledTimes(1);
		visit.close();
	});

	it('whose batch fails in the network: each hole asks on its own, nothing unhandled', async () => {
		const real_fetch = window.fetch;
		window.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
		const unhandled: unknown[] = [];
		const on_unhandled = (e: PromiseRejectionEvent) => {
			unhandled.push(e.reason);
			e.preventDefault();
		};
		window.addEventListener('unhandledrejection', on_unhandled);
		const visit = scope();
		try {
			start_early([ep('n1'), ep('n2')]);
			adopt_early_holes(lifeOf(visit));
			const own = vi.fn(async () => '<p>own</p>');
			expect(
				await Promise.all([
					ensure(frameAddress(ep('n1')), own),
					ensure(frameAddress(ep('n2')), own)
				])
			).toEqual(['<p>own</p>', '<p>own</p>']);
			await new Promise((r) => setTimeout(r, 50));
			expect(unhandled).toEqual([]);
		} finally {
			visit.close();
			window.fetch = real_fetch;
			window.removeEventListener('unhandledrejection', on_unhandled);
		}
	});

	it('left before the batch answers: the batch is cancelled in the network, nothing written', async () => {
		const { cancelled } = stub_network();
		start_early([ep('c1'), ep('c2')]);
		const visit = scope();
		adopt_early_holes(lifeOf(visit));
		visit.close();
		await expect.poll(() => cancelled).toHaveLength(1);
		expect(peek(frameAddress(ep('c1')))).toBeNull();
		expect(peek(frameAddress(ep('c2')))).toBeNull();
	});
});
