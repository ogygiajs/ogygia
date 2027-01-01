// A streamed page whose visitor leaves (#284): the response body is cancelled while late regions
// still stream. The page's generator must be ended (its `finally` runs: a database cursor closed,
// say), every source a merged stream holds must be ended too, and nothing more renders.
import { describe, expect, it, vi } from 'vitest';
import { scope } from '@ogygia/machine';
import {
	late_region_chunks,
	merge_chunks,
	own_page,
	page_slot_chunks,
	stream_document,
	until_drained,
	type LateChunk
} from '../src/stream.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DOC = '<html><head></head><body><main></main></body></html>';

/** A source of `n` chunks, one every 10 ms, that notes how far it got and whether it was ended. */
function source(name: string, n: number) {
	const seen = { made: 0, ended: false };
	async function* gen(): AsyncGenerator<LateChunk> {
		try {
			for (let i = 0; i < n; i++) {
				await sleep(10);
				seen.made++;
				yield { slot: `${name}${i}`, html: `<p>${name}${i}</p>` };
			}
		} finally {
			seen.ended = true;
		}
	}
	return { gen: gen(), seen };
}

describe('a streamed page the visitor left (#284)', () => {
	it('cancelling the body ends the page generator and renders nothing more', async () => {
		const page = source('p', 50);
		const res = stream_document(DOC, new Response(''), page.gen);
		const reader = res.body!.getReader();
		await reader.read(); // the document's head
		await reader.read(); // the first late chunk
		await reader.cancel();
		await sleep(60);
		expect(page.seen.ended).toBe(true);
		expect(page.seen.made).toBeLessThanOrEqual(2);
	});

	it('cancelling a merged, drained stream ends every source it holds, and only the chunk each was already asked for lands', async () => {
		const page = source('p', 50);
		const late = source('l', 50);
		const res = stream_document(
			DOC,
			new Response(''),
			until_drained(merge_chunks(page.gen, late.gen), () => null)
		);
		const reader = res.body!.getReader();
		await reader.read();
		await reader.read();
		await reader.cancel();
		const at_cancel = page.seen.made + late.seen.made;
		await sleep(60);
		expect(page.seen.ended).toBe(true);
		expect(late.seen.ended).toBe(true);
		const made = page.seen.made + late.seen.made;
		expect(made - at_cancel).toBeLessThanOrEqual(2);
		await sleep(60);
		expect(page.seen.made + late.seen.made).toBe(made);
	});
});

/** A page generator whose every chunk waits on a gate the test opens (or throws through), as
 *  router.ts composes it: its chunks merged with a late region that never settles, drained. */
function gated_page() {
	const seen = { asked: 0 };
	const gates: Array<{ open: (html: string) => void; fail: (e: unknown) => void }> = [];
	async function* gen(): AsyncGenerator<unknown> {
		for (;;) {
			seen.asked++;
			yield await new Promise<string>((open, fail) => gates.push({ open, fail }));
		}
	}
	const chunks = until_drained(
		merge_chunks(
			page_slot_chunks(own_page(gen(), scope())),
			late_region_chunks([{ id: 'r1', promise: new Promise(() => {}) }])
		),
		() => null
	);
	return { chunks, seen, gates };
}

describe('the page generator after the visitor left', () => {
	it('is asked for no chunk once the visitor has left', async () => {
		const page = gated_page();
		const reader = stream_document(DOC, new Response(''), page.chunks).body!.getReader();
		await reader.read();
		await sleep(0);
		page.gates.shift()!.open('<p>a</p>');
		await reader.read();
		await sleep(0);
		await reader.cancel();
		const asked = page.seen.asked;
		for (let i = 0; i < 4 && page.gates.length; i++) {
			page.gates.shift()!.open(`<p>${i}</p>`);
			await sleep(0);
		}
		expect(page.seen.asked).toBe(asked);
	});

	/** The page throws while a gate is open after the visitor left, once `settle` has run. */
	async function unheard_after_cancel(
		settle: (page: ReturnType<typeof gated_page>) => Promise<void>
	) {
		const unheard: unknown[] = [];
		const hear = (e: unknown) => void unheard.push(e);
		const others = process.listeners('unhandledRejection');
		process.removeAllListeners('unhandledRejection');
		process.on('unhandledRejection', hear);
		try {
			const page = gated_page();
			const reader = stream_document(DOC, new Response(''), page.chunks).body!.getReader();
			await reader.read();
			await sleep(0);
			page.gates.shift()!.open('<p>a</p>');
			await reader.read();
			await sleep(0);
			await reader.cancel();
			await settle(page);
			await sleep(20);
		} finally {
			process.off('unhandledRejection', hear);
			for (const l of others) process.on('unhandledRejection', l);
		}
		return unheard;
	}

	it('throwing in the chunk the visitor left on is no unhandled rejection', async () => {
		const unheard = await unheard_after_cancel(async (page) => {
			expect(page.gates).toHaveLength(1);
			page.gates.shift()!.fail(new Error('cursor gone'));
		});
		expect(unheard).toEqual([]);
	});

	it('throwing after the visitor left is no unhandled rejection', async () => {
		const unheard = await unheard_after_cancel(async (page) => {
			page.gates.shift()!.open('<p>b</p>');
			await sleep(0);
			for (const gate of page.gates.splice(0)) gate.fail(new Error('cursor gone'));
		});
		expect(unheard).toEqual([]);
	});
});

// A source whose own cleanup (its `finally`) throws as the visitor leaves: nobody waits on that
// ending, so the failure is said with a code, never dropped.
describe('a source whose cleanup fails as the visitor leaves', () => {
	async function* torn(): AsyncGenerator<LateChunk> {
		try {
			for (let i = 0; ; i++) {
				await sleep(10);
				yield { slot: `t${i}`, html: `<p>t${i}</p>` };
			}
		} finally {
			// eslint-disable-next-line no-unsafe-finally
			throw new Error('cursor close failed');
		}
	}

	async function warned_after_cancel(make: () => AsyncGenerator<LateChunk>) {
		const warns: unknown[][] = [];
		const spy = vi.spyOn(console, 'warn').mockImplementation((...a) => void warns.push(a));
		try {
			const reader = stream_document(DOC, new Response(''), make()).body!.getReader();
			await reader.read();
			await reader.read();
			await reader.cancel();
			await sleep(60);
		} finally {
			spy.mockRestore();
		}
		return warns;
	}

	it('a page generator: request_cleanup_failed, with the error', async () => {
		const warns = await warned_after_cancel(torn);
		const hit = warns.find((a) => String(a[0]).includes('request_cleanup_failed'));
		expect(hit).toBeDefined();
		expect((hit![1] as Error).message).toBe('cursor close failed');
	});

	it('a source a merged stream holds: request_cleanup_failed, with the error', async () => {
		const warns = await warned_after_cancel(() =>
			until_drained(merge_chunks(source('p', 50).gen, torn()), () => null)
		);
		expect(warns.some((a) => String(a[0]).includes('request_cleanup_failed'))).toBe(true);
	});
});

describe('a page generator as router.ts composes it, once the visitor leaves', () => {
	function composed(fail_in_finally: boolean) {
		const seen = { ended: 0 };
		const close = () => {
			seen.ended++;
			if (fail_in_finally) throw new Error('cursor close failed');
		};
		async function* page(): AsyncGenerator<unknown> {
			try {
				for (let i = 0; ; i++) {
					await sleep(10);
					yield `<p>${i}</p>`;
				}
			} finally {
				close();
			}
		}
		const chunks = until_drained(
			merge_chunks(
				page_slot_chunks(own_page(page(), scope())),
				late_region_chunks([{ id: 'r1', promise: new Promise(() => {}) }])
			),
			() => null
		);
		return { chunks, seen };
	}

	async function leave(chunks: AsyncGenerator<LateChunk>) {
		const reader = stream_document(DOC, new Response(''), chunks).body!.getReader();
		await reader.read();
		await reader.read();
		await reader.cancel();
		await sleep(60);
	}

	it('runs the page generator’s finally exactly once', async () => {
		const page = composed(false);
		await leave(page.chunks);
		expect(page.seen.ended).toBe(1);
	});

	it('says a throw from the page generator’s finally as request_cleanup_failed, never as an unhandled rejection', async () => {
		const warns: unknown[][] = [];
		const unheard: unknown[] = [];
		const hear = (e: unknown) => void unheard.push(e);
		const others = process.listeners('unhandledRejection');
		process.removeAllListeners('unhandledRejection');
		process.on('unhandledRejection', hear);
		const spy = vi.spyOn(console, 'warn').mockImplementation((...a) => void warns.push(a));
		try {
			const page = composed(true);
			await leave(page.chunks);
			expect(page.seen.ended).toBe(1);
		} finally {
			spy.mockRestore();
			process.off('unhandledRejection', hear);
			for (const l of others) process.on('unhandledRejection', l);
		}
		const hit = warns.find((a) => String(a[0]).includes('request_cleanup_failed'));
		expect((hit?.[1] as Error | undefined)?.message).toBe('cursor close failed');
		expect(unheard).toEqual([]);
	});
});

describe('a page yield that cannot bake', () => {
	it('ends the page generator, and a throw from its finally is said as request_cleanup_failed apart from the card', async () => {
		const seen = { ended: 0 };
		const close = () => {
			seen.ended++;
			throw new Error('cursor close failed');
		};
		async function* page(): AsyncGenerator<unknown> {
			try {
				yield 42;
			} finally {
				close();
			}
		}
		const warns: unknown[][] = [];
		const warn = vi.spyOn(console, 'warn').mockImplementation((...a) => void warns.push(a));
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		let text: string;
		try {
			text = await stream_document(
				DOC,
				new Response(''),
				page_slot_chunks(own_page(page(), scope()))
			).text();
		} finally {
			warn.mockRestore();
			error.mockRestore();
		}
		expect(seen.ended).toBe(1);
		expect(text).toContain('stream_yield_invalid');
		const hit = warns.find((a) => String(a[0]).includes('request_cleanup_failed'));
		expect((hit?.[1] as Error | undefined)?.message).toBe('cursor close failed');
	});
});

describe('a later page yield that cannot bake', () => {
	it('waits for the page generator’s finally to end before the card is written and the stream closes', async () => {
		const seen = { started: 0, cleaned: false };
		async function* page(): AsyncGenerator<unknown> {
			try {
				yield '<p>first</p>';
				yield 42;
			} finally {
				seen.started++;
				await sleep(30);
				seen.cleaned = true;
			}
		}
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const cleaned_at: Record<string, boolean> = {};
		try {
			const owned = own_page(page(), scope());
			const first = await owned.gen.next();
			expect(first.done).toBe(false);
			const reader = stream_document(
				DOC,
				new Response(''),
				page_slot_chunks(owned)
			).body!.getReader();
			const dec = new TextDecoder();
			for (;;) {
				const n = await reader.read();
				if (n.done) {
					cleaned_at.closed = seen.cleaned;
					break;
				}
				if (dec.decode(n.value).includes('stream_yield_invalid')) cleaned_at.card = seen.cleaned;
			}
		} finally {
			error.mockRestore();
		}
		expect(cleaned_at).toEqual({ card: true, closed: true });
		expect(seen.started).toBe(1);
	});
});

describe('a streamed page that fails before its stream starts', () => {
	/** A page generator that yields `first`, then `<p>more</p>`, and counts how often its `finally` runs. */
	function counted(first: unknown) {
		const seen = { ended: 0 };
		async function* gen(): AsyncGenerator<unknown> {
			try {
				yield first;
				yield '<p>more</p>';
			} finally {
				seen.ended++;
			}
		}
		return { gen, seen };
	}

	/** GETs `/p` as a document, reads the answer (or takes its throw), then ends the request. */
	async function get_and_end(app: { fetch: (r: Request) => Promise<Response | null> }) {
		const visit = new AbortController();
		const answer = await app
			.fetch(new Request('http://x/p', { headers: { accept: 'text/html' }, signal: visit.signal }))
			.then(
				async (res) => (await res!.text(), 'answered'),
				(e: unknown) => (e instanceof Error ? e.message : String(e))
			);
		visit.abort();
		await sleep(20);
		return answer;
	}

	it('ends the page generator once when its first yield cannot bake', async () => {
		const { routes, page } = await import('../src/index.ts');
		const page_gen = counted(42);
		expect(await get_and_end(routes({ '/p': page(page_gen.gen) }))).toMatch(/stream_yield_invalid/);
		expect(page_gen.seen.ended).toBe(1);
	});

	it('ends the page generator once when its layout throws while the document renders', async () => {
		const { routes, page, layout } = await import('../src/index.ts');
		const broken = layout('broken', (() => {
			throw new Error('layout broke');
		}) as never);
		const page_gen = counted('<p>first</p>');
		expect(await get_and_end(routes(broken({ '/p': page(page_gen.gen) })))).toBe('layout broke');
		expect(page_gen.seen.ended).toBe(1);
	});

	it('does not run the page, and answers nothing, when the request was already aborted', async () => {
		const { routes, page } = await import('../src/index.ts');
		const seen = { started: 0 };
		async function* gen(): AsyncGenerator<unknown> {
			seen.started++;
			yield '<p>first</p>';
		}
		const app = routes({ '/p': page(gen) });
		const answer = await app
			.fetch(
				new Request('http://x/p', {
					headers: { accept: 'text/html' },
					signal: AbortSignal.abort()
				})
			)
			.then(
				async (res) => `answered ${res!.status}`,
				(e: unknown) => (e instanceof Error ? e.name : String(e))
			);
		expect(answer).toBe('AbortError');
		expect(seen.started).toBe(0);
	});
});

describe('a streamed page whose request ends while a late part is still out (#2939)', () => {
	/** A body over a source that never yields, under a request the test ends; its head already read. */
	async function streaming() {
		const request = scope();
		async function* hung(): AsyncGenerator<LateChunk> {
			yield await new Promise<never>(() => {});
		}
		const reader = stream_document(
			DOC,
			new Response(''),
			hung(),
			undefined,
			request
		).body!.getReader();
		await reader.read();
		return { request, reader };
	}

	/** What the next read of `reader` comes to within 50 ms: a chunk, the end, an error, or nothing. */
	function next_of(reader: ReadableStreamDefaultReader<Uint8Array>) {
		return Promise.race([
			reader.read().then(
				(n) => (n.done ? 'done' : 'chunk'),
				(e: unknown) => (e instanceof Error ? e.name : String(e))
			),
			sleep(50).then(() => 'still open')
		]);
	}

	it('ends the body with an abort, so a reader neither waits for ever nor takes the cut page for whole', async () => {
		const { request, reader } = await streaming();
		request.close();
		expect(await next_of(reader)).toBe('AbortError');
	});

	it('ends a body the visitor already cancelled only once, with nothing thrown or unhandled, when the request ends after', async () => {
		const unheard: unknown[] = [];
		const hear = (e: unknown) => void unheard.push(e);
		const others = process.listeners('unhandledRejection');
		process.removeAllListeners('unhandledRejection');
		process.on('unhandledRejection', hear);
		try {
			const { request, reader } = await streaming();
			await reader.cancel();
			expect(() => request.close()).not.toThrow();
			await sleep(20);
			await expect(reader.closed).resolves.toBeUndefined();
		} finally {
			process.off('unhandledRejection', hear);
			for (const l of others) process.on('unhandledRejection', l);
		}
		expect(unheard).toEqual([]);
	});

	/** A body over a source whose first next the test settles, then ends the request in the
	 *  microtask after the source's answer lands, before the stream reads it; all it carried. */
	async function ended_as_it_lands(
		settle: (gate: PromiseWithResolvers<IteratorResult<LateChunk>>) => void
	) {
		const request = scope();
		const gate = Promise.withResolvers<IteratorResult<LateChunk>>();
		const rest = {
			next: () => gate.promise,
			return: async () => ({ done: true, value: undefined }) as const,
			throw: async (e: unknown) => Promise.reject(e),
			[Symbol.asyncIterator]() {
				return this;
			},
			[Symbol.asyncDispose]: async () => {}
		} as AsyncGenerator<LateChunk>;
		const reader = stream_document(
			DOC,
			new Response(''),
			rest,
			undefined,
			request
		).body!.getReader();
		await reader.read();
		await sleep(0);
		settle(gate);
		queueMicrotask(() => request.close());
		const carried: string[] = [];
		const dec = new TextDecoder();
		for (;;) {
			const n = await Promise.race([
				reader.read().then(
					(r) => (r.done ? 'done' : dec.decode(r.value)),
					(e: unknown) => (e instanceof Error ? e.name : String(e))
				),
				sleep(50).then(() => 'still open')
			]);
			carried.push(n);
			if (!n.startsWith('<')) return carried;
		}
	}

	it('ends the body when the request ends just as the source throws, with no card written', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			expect(await ended_as_it_lands((g) => g.reject(new Error('cursor gone')))).toEqual([
				'AbortError'
			]);
		} finally {
			error.mockRestore();
		}
	});

	it('writes nothing when the request ends just as the source yields, and ends the body', async () => {
		expect(
			await ended_as_it_lands((g) =>
				g.resolve({ done: false, value: { slot: 'r1', html: '<p>late</p>' } })
			)
		).toEqual(['AbortError']);
	});
});
