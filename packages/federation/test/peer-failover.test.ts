/**
 * A peer with replicas: a read that one origin answers with a server error (5xx) is asked of the
 * next; any other answer is the answer. A mutation is never asked twice. A cached document turns
 * stale the moment its ttl has passed, not a tick later.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isHttpError } from '@ogygia/router';
import { PeerHandle } from '../src/peer.ts';
import { set_federation } from '../src/registry.ts';
import { set_current_request } from '../../core/src/plugin/facts.ts';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	set_federation(null);
	set_current_request(null);
});

/** a page document and a widget document in one answer, so either read can take it */
const doc_json = (body: string, status = 200) =>
	JSON.stringify({ status, title: 't', css: [], body, html: `<p>${body}</p>` });

/** origins a.test and b.test: a.test answers `a_status`, b.test answers 200; the hosts asked */
function replicas(a_status: number): string[] {
	const hit: string[] = [];
	vi.stubGlobal('fetch', async (u: URL | string) => {
		const host = new URL(String(u)).host;
		hit.push(host);
		if (host === 'a.test') return new Response(doc_json('from-a', a_status), { status: a_status });
		return new Response(doc_json('from-b'));
	});
	return hit;
}

/** a 200 whose body sends a part, then fails with `reason` when `fail` is called */
function cut_answer(reason: () => unknown): {
	res: Response;
	fail: () => void;
} {
	let control!: ReadableStreamDefaultController<Uint8Array>;
	const stream = new ReadableStream<Uint8Array>({
		start: (c) => {
			control = c;
			c.enqueue(new TextEncoder().encode('<p>half'));
		}
	});
	return { res: new Response(stream), fail: () => control.error(reason()) };
}

const cms = () => new PeerHandle('cms', { origin: ['http://a.test', 'http://b.test'] }, 'shell');

describe('replica failover on a server error', () => {
	for (const status of [500, 503]) {
		it(`a page read the first origin answers ${status} is asked of the next`, async () => {
			const hit = replicas(status);
			expect((await cms().doc('/p', '')).body).toBe('from-b');
			expect(hit).toEqual(['a.test', 'b.test']);
		});

		it(`a widget read the first origin answers ${status} is asked of the next`, async () => {
			const hit = replicas(status);
			expect((await cms().widgetDoc('card')).html).toContain('from-b');
			expect(hit).toEqual(['a.test', 'b.test']);
		});
	}

	it('a page answer below 500 is the answer: the next origin is not asked', async () => {
		const hit = replicas(404);
		expect((await cms().doc('/p', '')).body).toBe('from-a');
		expect(hit).toEqual(['a.test']);
	});

	it('a widget answer below 500 is the answer: the next origin is not asked', async () => {
		const hit = replicas(499);
		await cms()
			.widgetDoc('card')
			.catch(() => null); // ok: a 499 is an error answer; what counts is who was asked
		expect(hit).toEqual(['a.test']);
	});

	it('a mutation the first origin answers 503 is never sent to a replica', async () => {
		const hit = replicas(503);
		const body = new TextEncoder().encode('a=1').buffer as ArrayBuffer;
		await cms()
			.postDoc('/p', '', body, 'application/x-www-form-urlencoded')
			.catch(() => null); // ok: the 503 is the answer; what counts is that b.test never saw it
		expect(hit).toEqual(['a.test']);
	});
	/** origins a.test and b.test: a.test answers a 200 whose body is cut by `cut`, b.test answers
	 *  200; the hosts asked */
	function cut_replicas(cut: (fail: () => void) => void, reason: () => unknown): string[] {
		const hit: string[] = [];
		vi.stubGlobal('fetch', async (u: URL | string) => {
			const host = new URL(String(u)).host;
			hit.push(host);
			if (host === 'b.test') return new Response(doc_json('from-b'));
			const { res, fail } = cut_answer(reason);
			cut(fail);
			return res;
		});
		return hit;
	}

	const CUTS = [
		['cut off partway', () => new TypeError('terminated')],
		['past its time', () => new DOMException('timed out', 'TimeoutError')]
	] as const;

	for (const [name, reason] of CUTS) {
		it(`a page read whose first origin's 200 body is ${name} is asked of the next`, async () => {
			const hit = cut_replicas(queueMicrotask, reason);
			expect((await cms().doc('/p', '')).body).toBe('from-b');
			expect(hit).toEqual(['a.test', 'b.test']);
		});

		it(`a widget read whose first origin's 200 body is ${name} is asked of the next`, async () => {
			const hit = cut_replicas(queueMicrotask, reason);
			expect((await cms().widgetDoc('card')).html).toContain('from-b');
			expect(hit).toEqual(['a.test', 'b.test']);
		});
	}

	it("a page read whose only origin's 200 body is cut off is a 504, said as unreachable", async () => {
		vi.stubGlobal('fetch', async () => {
			const { res, fail } = cut_answer(() => new TypeError('terminated'));
			queueMicrotask(fail);
			return res;
		});
		const warned: string[] = [];
		vi.spyOn(console, 'warn').mockImplementation(
			(...a: unknown[]) => void warned.push(a.join(' '))
		);
		const one = new PeerHandle('cms', { origin: 'http://a.test' }, 'shell');
		const e = await one.doc('/p', '').catch((err: unknown) => err);
		expect(isHttpError(e) && e.status).toBe(504);
		expect(warned.some((w) => w.includes('federation_peer_unreachable'))).toBe(true);
	});

	it('the visitor leaving while a widget body is read ends the read unsaid, and asks no more', async () => {
		const visitor = new AbortController();
		const request = new Request('http://shell.test/p', {
			signal: visitor.signal
		});
		set_current_request(() => request);
		const hit = cut_replicas(
			(fail) =>
				queueMicrotask(() => {
					visitor.abort(new DOMException('left', 'AbortError'));
					fail();
				}),
			() => visitor.signal.reason
		);
		const warned: string[] = [];
		vi.spyOn(console, 'warn').mockImplementation(
			(...a: unknown[]) => void warned.push(a.join(' '))
		);
		await expect(cms().widgetDoc('card')).rejects.toThrow('left');
		expect(hit).toEqual(['a.test']);
		expect(warned).toEqual([]);
	});
});

describe('region endpoint replicas', () => {
	function endpoint_replicas(a: () => Response): string[] {
		const hit: string[] = [];
		vi.stubGlobal('fetch', async (u: URL | string) => {
			const host = new URL(String(u)).host;
			hit.push(host);
			return host === 'a.test' ? a() : new Response('<p>from-b</p>');
		});
		return hit;
	}

	it('an origin that does not answer: the next is asked', async () => {
		const hit = endpoint_replicas(() => {
			throw new TypeError('down');
		});
		const res = await cms().endpoint('/__ogygia__?x=1');
		expect(res).toMatchObject({ status: 200 });
		expect(hit).toEqual(['a.test', 'b.test']);
	});

	it('an origin that answers 500: the next is asked', async () => {
		const hit = endpoint_replicas(() => new Response('oops', { status: 500 }));
		expect(await cms().endpoint('/__ogygia__?x=1')).toMatchObject({
			status: 200
		});
		expect(hit).toEqual(['a.test', 'b.test']);
	});

	for (const [name, reason] of [
		['cut off partway', () => new TypeError('terminated')],
		['past its time', () => new DOMException('timed out', 'TimeoutError')]
	] as const) {
		it(`an origin whose 200 body is ${name} counts as no answer: the next is asked (#2872)`, async () => {
			const hit = endpoint_replicas(() => {
				const { res, fail } = cut_answer(reason);
				queueMicrotask(fail);
				return res;
			});
			const res = await cms().endpoint('/__ogygia__?x=1');
			expect(res).toEqual({ status: 200, html: '<p>from-b</p>' });
			expect(hit).toEqual(['a.test', 'b.test']);
		});
	}

	it('the visitor leaving while a 200 body is read ends the hole with no answer, and asks no more (#2872)', async () => {
		const visitor = new AbortController();
		const request = new Request('http://shell.test/og/frag', {
			signal: visitor.signal
		});
		set_current_request(() => request);
		const hit = endpoint_replicas(() => {
			const { res, fail } = cut_answer(() => visitor.signal.reason);
			queueMicrotask(() => {
				visitor.abort(new DOMException('left', 'AbortError'));
				fail();
			});
			return res;
		});
		expect(await cms().endpoint('/__ogygia__?x=1')).toBeNull();
		expect(hit).toEqual(['a.test']);
	});

	it('a target without its leading slash is refused before any origin is asked', async () => {
		const hit = endpoint_replicas(() => new Response('<p>a</p>'));
		expect(await cms().endpoint('__ogygia__?x=1')).toBeNull();
		expect(hit).toEqual([]);
	});
});

describe('the document cache ttl', () => {
	it('a copy exactly ttl old is stale: the read starts a refresh', async () => {
		let calls = 0;
		vi.stubGlobal('fetch', async () => new Response(doc_json(`v${++calls}`)));
		const now = vi.spyOn(Date, 'now');
		const t0 = 1_000_000;
		now.mockReturnValue(t0);
		const peer = new PeerHandle(
			'cms',
			{ origin: 'http://mfe.test', cache: { ttl: 1000 } },
			'shell'
		);
		await peer.doc('/p', '');

		now.mockReturnValue(t0 + 999); // still fresh
		expect((await peer.doc('/p', '')).body).toBe('v1');
		expect(calls).toBe(1);

		now.mockReturnValue(t0 + 1000); // exactly ttl old: stale, served, refreshed
		expect((await peer.doc('/p', '')).body).toBe('v1');
		await new Promise((r) => setTimeout(r, 0));
		expect(calls).toBe(2);
	});
});

describe('answers a read skips are let go, not held', () => {
	/** a fetch that answers each ask with `answer`; at each ask, how many answers before it were
	 *  neither read nor let go, and how many are now */
	function asks(answer: (u: URL) => Response): { at_ask: number[]; held: () => number } {
		const answers: Response[] = [];
		const held = () => answers.filter((r) => r.body !== null && !r.bodyUsed).length;
		const at_ask: number[] = [];
		vi.stubGlobal('fetch', async (u: URL | string) => {
			at_ask.push(held());
			const res = answer(new URL(String(u)));
			answers.push(res);
			return res;
		});
		return { at_ask, held };
	}

	const from_b = (u: URL, body: string) => (u.host === 'b.test' ? new Response(body) : null);

	it("a region endpoint's 500 is let go before the next origin is asked (#2873)", async () => {
		const seen = asks((u) => from_b(u, '<p>b</p>') ?? new Response('oops', { status: 500 }));
		expect(await cms().endpoint('/__ogygia__?x=1')).toEqual({ status: 200, html: '<p>b</p>' });
		expect(seen.at_ask).toEqual([0, 0]);
		expect(seen.held()).toBe(0);
	});

	it("a region endpoint's expired 403 is let go before the renewal is asked (#2873)", async () => {
		const seen = asks((u) =>
			u.searchParams.has('renew')
				? new Response('<p>renewed</p>')
				: new Response('expired', { status: 403, headers: { 'x-ogygia-deny': 'expired' } })
		);
		expect(await cms().endpoint('/__ogygia__?x=1')).toEqual({
			status: 200,
			html: '<p>renewed</p>'
		});
		expect(seen.at_ask).toEqual([0, 0]);
		expect(seen.held()).toBe(0);
	});

	for (const status of [401, 403, 404]) {
		it(`a region endpoint's ${status} that fails the hole is let go (#2873)`, async () => {
			const seen = asks(() => new Response('no', { status }));
			expect(await cms().endpoint('/__ogygia__?x=1')).toBeNull();
			expect(seen.held()).toBe(0);
		});
	}

	it('a region endpoint every origin answers 500 lets every answer go (#2873)', async () => {
		const seen = asks(() => new Response('oops', { status: 500 }));
		expect(await cms().endpoint('/__ogygia__?x=1')).toBeNull();
		expect(seen.at_ask).toEqual([0, 0]);
		expect(seen.held()).toBe(0);
	});

	it("a page read's 500 is let go before the next origin is asked (#2873)", async () => {
		const seen = asks(
			(u) => from_b(u, doc_json('from-b')) ?? new Response('oops', { status: 500 })
		);
		expect((await cms().doc('/p', '')).body).toBe('from-b');
		expect(seen.at_ask).toEqual([0, 0]);
		expect(seen.held()).toBe(0);
	});

	it("a widget read's 503 is let go before the next origin is asked (#2873)", async () => {
		const seen = asks(
			(u) => from_b(u, doc_json('from-b')) ?? new Response('busy', { status: 503 })
		);
		expect((await cms().widgetDoc('card')).html).toContain('from-b');
		expect(seen.at_ask).toEqual([0, 0]);
		expect(seen.held()).toBe(0);
	});

	it("a page read's 500 is let go when the next origin answers a redirect (#2873)", async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const seen = asks((u) =>
			u.host === 'b.test'
				? new Response('moved', {
						status: 302,
						headers: { location: 'http://c.test/' }
					})
				: new Response('oops', { status: 500 })
		);
		await expect(cms().doc('/p', '')).rejects.toMatchObject({ status: 502 });
		expect(seen.held()).toBe(0);
	});
});
