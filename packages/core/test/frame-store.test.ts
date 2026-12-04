import { afterEach, describe, expect, it, vi } from 'vitest';
import { observe, STALE } from '@ogygia/machine';
import * as frames from './_frames.ts';

afterEach(() => frames._reset());

/** A fetcher whose resolution you control, and that records whether it was aborted. */
function deferred(html = 'HTML') {
	let resolve!: (v: string) => void;
	let reject!: (e: unknown) => void;
	let aborted = false;
	const p = new Promise<string>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	const fetcher = (signal: AbortSignal) => {
		signal.addEventListener('abort', () => (aborted = true));
		return p;
	};
	return {
		fetcher,
		resolve: (v = html) => resolve(v),
		reject: (e: unknown = new Error('boom')) => reject(e),
		get aborted() {
			return aborted;
		}
	};
}

describe('frame-store: dedupe', () => {
	it('N callers on the same address share ONE fetch', async () => {
		const d = deferred('X');
		const spy = vi.fn(d.fetcher);
		const a = frames.ensure('/r?sig=1', spy);
		const b = frames.ensure('/r?sig=1', spy);
		const c = frames.ensure('/r?sig=1', spy);
		expect(spy).toHaveBeenCalledTimes(1);
		d.resolve('X');
		expect(await Promise.all([a, b, c])).toEqual(['X', 'X', 'X']);
	});

	it('different addresses fetch independently', () => {
		const spy = vi.fn(deferred().fetcher);
		// oxlint-disable-next-line typescript/no-floating-promises -- the test asks only that the fetch starts; its answer never comes
		frames.ensure('/r?sig=1', spy);
		// oxlint-disable-next-line typescript/no-floating-promises -- as above, for the second address
		frames.ensure('/r?sig=2', spy);
		expect(spy).toHaveBeenCalledTimes(2);
	});

	it('resolved content is reused without refetching', async () => {
		const d = deferred('ONE');
		const spy = vi.fn(d.fetcher);
		const first = frames.ensure('/r?sig=1', spy);
		d.resolve('ONE');
		await first;
		const again = await frames.ensure('/r?sig=1', vi.fn());
		expect(again).toBe('ONE');
		expect(spy).toHaveBeenCalledTimes(1);
	});
});

describe('frame-store: staleness', () => {
	it('an older answer never replaces a newer one, nor does one of the same stamp', () => {
		const older = frames.stamp();
		const newer = frames.stamp();
		expect(frames.write({ a: '/x', v: newer, html: 'new' })).toBe(true);
		expect(frames.write({ a: '/x', v: older, html: 'old' })).toBe(false);
		expect(frames.write({ a: '/x', v: newer, html: 'again' })).toBe(false);
		expect(frames.peek('/x')?.html).toBe('new');
	});

	it('a request that started before a streamed frame cannot overwrite it', async () => {
		const own = deferred('OWN-old');
		const fetching = frames.ensure('/r?sig=1', own.fetcher); // its stamp: taken at its start
		frames.write({ a: '/r?sig=1', v: frames.stamp(), html: 'STREAMED' }); // a later write
		own.resolve();
		expect(await fetching).toBe('STREAMED');
		expect(frames.peek('/r?sig=1')?.html).toBe('STREAMED');
	});

	it('a slow response that started earlier cannot overwrite a newer one', async () => {
		// Two forced fetches race; the SECOND to start gets the higher ticket and takes the place of
		// the first: the first is aborted, its caller joins the second, and a late answer of the first
		// (a fetcher that ignores its signal) is never written.
		const slow = deferred('SLOW-old');
		const fast = deferred('FAST-new');
		const pSlow = frames.ensure('/r?sig=1', slow.fetcher, { force: true }); // ticket 1
		const pFast = frames.ensure('/r?sig=1', fast.fetcher, { force: true }); // ticket 2
		expect(slow.aborted).toBe(true);
		fast.resolve('FAST-new'); // ticket 2 applies
		await pFast;
		expect(frames.peek('/r?sig=1')?.html).toBe('FAST-new');
		slow.resolve('SLOW-old'); // ticket 1 arrives late — dropped
		expect(await pSlow).toBe('FAST-new');
		expect(frames.peek('/r?sig=1')?.html).toBe('FAST-new');
	});
});

describe('frame-store: every answer at an address is a move', () => {
	/** The stored-answer moves heard while `run` writes, one line each. */
	function moves_of(run: () => void): string[] {
		const heard: string[] = [];
		const off = observe((name, from, to) => {
			if (name === 'stored-answer') heard.push(`${from.kind} -> ${to ? to.kind : 'stopped'}`);
		});
		try {
			run();
		} finally {
			off();
		}
		return heard;
	}

	it('an applied answer, a newer one, and each dropped one are moves of the address’s stored answer', () => {
		const heard = moves_of(() => {
			frames.write({ a: '/x', v: 1, html: 'a' });
			frames.write({ a: '/x', v: 2, html: 'b' });
			frames.write({ a: '/x', v: 1, html: 'older request' });
			frames.write({ a: '/x', v: 3, d: 5, html: 'c' });
			frames.write({ a: '/x', v: 4, d: 4, html: 'older data' });
		});
		expect(heard).toEqual([
			'empty -> shown',
			'shown -> shown',
			'shown -> kept',
			'kept -> shown',
			'shown -> kept'
		]);
		expect(frames.peek('/x')).toEqual({ v: 3, d: 5, html: 'c' });
	});

	it('a dropped answer’s move names what was dropped and why, and keeps what is shown', () => {
		const states: object[] = [];
		const off = observe((name, _from, to) => {
			if (name === 'stored-answer' && to) states.push(to);
		});
		frames.write({ a: '/y', v: 2, d: 7, html: 'shown' });
		frames.write({ a: '/y', v: 3, d: 6, html: 'older data' });
		frames.write({ a: '/y', v: 1, d: 7, html: 'older request' });
		off();
		expect(states).toEqual([
			{ kind: 'shown', v: 2, d: 7, html: 'shown' },
			{ kind: 'kept', v: 2, d: 7, html: 'shown', dropped: { v: 3, d: 6, why: 'older data' } },
			{ kind: 'kept', v: 2, d: 7, html: 'shown', dropped: { v: 1, d: 7, why: 'older request' } }
		]);
	});

	it('an address the store lets go ends its stored answer', () => {
		vi.useFakeTimers();
		try {
			const heard = moves_of(() => {
				frames.write({ a: '/gone', v: 1, html: 'x' });
				vi.advanceTimersByTime(60_000);
			});
			expect(heard).toEqual(['empty -> shown', 'shown -> stopped']);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('frame-store: lifecycle', () => {
	it('the fetch is aborted only when the LAST caller leaves', () => {
		const d = deferred();
		const a = new AbortController();
		const b = new AbortController();
		void frames.ensure('/r?sig=1', d.fetcher, { signal: a.signal });
		void frames.ensure('/r?sig=1', d.fetcher, { signal: b.signal }); // (deduped: one fetch)
		a.abort();
		expect(d.aborted).toBe(false); // one caller still there
		b.abort();
		expect(d.aborted).toBe(true); // last one out
	});

	it('a fetch every caller left writes nothing, even when its fetcher answers anyway', async () => {
		const d = deferred('LATE');
		const leave = new AbortController();
		const left = frames.ensure('/r?sig=late', d.fetcher, { signal: leave.signal });
		leave.abort();
		expect(await left).toBe(STALE);
		expect(d.aborted).toBe(true);
		d.resolve('LATE'); // (a fetcher that does not stop on its signal)
		await new Promise((r) => setTimeout(r, 0));
		expect(frames.peek('/r?sig=late')).toBeNull();
	});

	it('a caller that leaves gets STALE at once; the others still get the answer', async () => {
		const d = deferred('X');
		const leave = new AbortController();
		const leaving = frames.ensure('/r?sig=1', d.fetcher, { signal: leave.signal });
		const staying = frames.ensure('/r?sig=1', d.fetcher, { signal: new AbortController().signal });
		leave.abort();
		expect(await leaving).toBe(STALE);
		d.resolve('X');
		expect(await staying).toBe('X');
	});

	it('a caller of a fetch that ended touches nothing newer at its address when it leaves', async () => {
		const first = deferred('ONE');
		const old = new AbortController();
		const failed = frames.ensure('/r?sig=1', first.fetcher, { signal: old.signal });
		first.reject(new Error('net'));
		await expect(failed).rejects.toThrow('net');
		const retry = deferred('TWO');
		const fresh = frames.ensure('/r?sig=1', retry.fetcher, {
			signal: new AbortController().signal
		});
		old.abort(); // (the copy that fetched first leaves)
		expect(retry.aborted).toBe(false);
		retry.resolve('TWO');
		expect(await fresh).toBe('TWO');
	});

	it('a forced fetch takes the place of the one out: its callers join the forced one', async () => {
		const older = deferred('OLD');
		const joined = frames.ensure('/r?sig=1', older.fetcher, {
			signal: new AbortController().signal
		});
		const forced = deferred('NEW');
		const refresh = frames.ensure('/r?sig=1', forced.fetcher, { force: true });
		expect(older.aborted).toBe(true); // (nobody waits on it any more)
		forced.resolve();
		expect(await refresh).toBe('NEW');
		expect(await joined).toBe('NEW');
	});

	it('a joiner of the forced fetch that leaves does not end it for its caller', async () => {
		const older = deferred();
		const leave = new AbortController();
		const joined = frames.ensure('/r?sig=1', older.fetcher, { signal: leave.signal });
		const forced = deferred('NEW');
		const refresh = frames.ensure('/r?sig=1', forced.fetcher, { force: true });
		await Promise.resolve(); // (the joiner of the older fetch moves onto the forced one)
		leave.abort();
		expect(await joined).toBe(STALE);
		expect(forced.aborted).toBe(false);
		forced.resolve();
		expect(await refresh).toBe('NEW');
	});

	it('a rejected fetch propagates to every joined caller and clears in-flight', async () => {
		const d = deferred();
		const a = frames.ensure('/r?sig=1', d.fetcher);
		const b = frames.ensure('/r?sig=1', d.fetcher);
		d.reject(new Error('net'));
		await expect(a).rejects.toThrow('net');
		await expect(b).rejects.toThrow('net');
		// A later ensure starts a fresh fetch (in-flight was cleared on failure).
		const spy = vi.fn(deferred('RETRY').fetcher);
		// oxlint-disable-next-line typescript/no-floating-promises -- the test asks only that a fresh fetch starts; its answer never comes
		frames.ensure('/r?sig=1', spy);
		expect(spy).toHaveBeenCalledTimes(1);
	});

	it('subscribers are notified on apply and stop after unsubscribe', () => {
		const seen: string[] = [];
		const off = frames.subscribe('/x', (f) => seen.push(f.html));
		frames.write({ a: '/x', v: frames.stamp(), html: 'a' });
		frames.write({ a: '/x', v: frames.stamp(), html: 'b' });
		off();
		frames.write({ a: '/x', v: frames.stamp(), html: 'c' });
		expect(seen).toEqual(['a', 'b']);
	});
});

describe('frame-store: renewal', () => {
	it('a renewed capability is the address’s, for every element bound there', () => {
		expect(frames.renewal('id|p')).toBeNull();
		frames.renew('id|p', '/__ogygia__?id=id&props=p&exp=2&sig=new');
		expect(frames.renewal('id|p')).toBe('/__ogygia__?id=id&props=p&exp=2&sig=new');
		expect(frames.renewal('id|other')).toBeNull();
	});
});

describe('frame-store: eviction (no leak)', () => {
	afterEach(() => vi.useRealTimers());

	it('a write with NO subscriber evicts after the TTL (orphan writes do not leak)', () => {
		vi.useFakeTimers();
		// A single-flight mutation (or a live tick whose address changes) writes an address nothing is
		// bound to. It must not linger forever — nothing ever subscribes to trigger cleanup.
		frames.write({ a: '/orphan', v: frames.stamp(), html: 'x' });
		expect(frames.peek('/orphan')?.html).toBe('x'); // still here for a late binder
		vi.advanceTimersByTime(60_000);
		expect(frames.peek('/orphan')).toBeNull(); // dropped
	});

	it('a late binder within the TTL window still catches an unbound write (prefetch semantics)', () => {
		vi.useFakeTimers();
		frames.write({ a: '/warm', v: frames.stamp(), html: 'seeded' });
		vi.advanceTimersByTime(30_000); // half the window
		const seen: string[] = [];
		frames.subscribe('/warm', (f) => seen.push(f.html)); // mounts late — replays current content
		expect(seen).toEqual(['seeded']);
		vi.advanceTimersByTime(60_000); // subscribing cancelled the evict; still held while bound
		expect(frames.peek('/warm')?.html).toBe('seeded');
	});

	it('the store keeps at most 2000 addresses, but never lets a bound or fetched one go', () => {
		const seen: string[] = [];
		frames.subscribe('/bound', (f) => seen.push(f.html));
		frames.write({ a: '/bound', v: frames.stamp(), html: 'kept' });
		void frames.ensure('/fetching', deferred().fetcher);
		for (let i = 0; i < 2100; i++) frames.write({ a: `/idle${i}`, v: frames.stamp(), html: 'x' });
		expect(frames.peek('/bound')?.html).toBe('kept'); // bound: never evicted
		expect(frames.is_idle('/fetching')).toBe(false); // its fetch is still out
		expect(frames.peek('/idle0')).toBeNull(); // the oldest idle ones went
		expect(frames.peek('/idle2099')?.html).toBe('x');
		frames.write({ a: '/bound', v: frames.stamp(), html: 'again' });
		expect(seen).toEqual(['kept', 'again']);
	});

	it('a subscribed address is NOT evicted by its own writes', () => {
		vi.useFakeTimers();
		frames.subscribe('/live', () => {});
		frames.write({ a: '/live', v: frames.stamp(), html: 'a' });
		frames.write({ a: '/live', v: frames.stamp(), html: 'b' });
		vi.advanceTimersByTime(120_000);
		expect(frames.peek('/live')?.html).toBe('b'); // bound → kept
	});
});

describe('frame-store: reservation (single-flight navigation)', () => {
	it('ensure() JOINS a reservation instead of fetching; write() fulfils it', async () => {
		// A batch reserves the address before the binder connects. The binder's ensure() must NOT fetch.
		frames.reserve('/r?sig=1');
		const spy = vi.fn(deferred().fetcher);
		const joined = frames.ensure('/r?sig=1', spy);
		expect(spy).not.toHaveBeenCalled(); // joined the batch — no per-region fetch
		frames.write({ a: '/r?sig=1', v: frames.stamp(), html: 'FROM-BATCH' }); // frame lands
		expect(await joined).toBe('FROM-BATCH');
		expect(frames.peek('/r?sig=1')?.html).toBe('FROM-BATCH');
	});

	it('release() misses an undelivered reservation, so the binder that joined it fetches on its own', async () => {
		frames.reserve('/r?sig=1');
		const own = deferred('OWN');
		const spy = vi.fn(own.fetcher);
		const joined = frames.ensure('/r?sig=1', spy);
		expect(spy).not.toHaveBeenCalled(); // joined the batch
		frames.release('/r?sig=1'); // batch ended, no frame for this address
		await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
		own.resolve();
		expect(await joined).toBe('OWN');
		// A fresh ensure now finds the content (reservation over).
		const later = vi.fn(deferred('LATE').fetcher);
		expect(await frames.ensure('/r?sig=1', later)).toBe('OWN');
		expect(later).not.toHaveBeenCalled();
	});

	it('fail() rejects the binders that joined a reservation with its error, and none fetches on its own (#2371)', async () => {
		frames.reserve('/r?sig=1');
		const spy = vi.fn(deferred('OWN').fetcher);
		const joined = frames.ensure('/r?sig=1', spy);
		const error = new Error('status 503');
		frames.fail('/r?sig=1', error);
		await expect(joined).rejects.toBe(error);
		expect(spy).not.toHaveBeenCalled();
		frames.release('/r?sig=1');
		const own = deferred('AGAIN');
		const again = frames.ensure('/r?sig=1', own.fetcher);
		own.resolve();
		expect(await again, 'the next ask is its own: a failure is never kept').toBe('AGAIN');
	});

	it('a binder that joined a reservation and left is not fetched for when the batch misses', async () => {
		frames.reserve('a');
		const leave = new AbortController();
		const spy = vi.fn(deferred().fetcher);
		const leaving = frames.ensure('a', spy, { signal: leave.signal });
		leave.abort();
		frames.release('a');
		expect(await leaving).toBe(STALE);
		expect(spy).not.toHaveBeenCalled();
	});

	it('the last joiner leaving a reservation lets it go, and a later binder still joins the batch', async () => {
		frames.reserve('/r?sig=1');
		const leave = new AbortController();
		const leaving = frames.ensure('/r?sig=1', vi.fn(), { signal: leave.signal });
		leave.abort();
		expect(await leaving).toBe(STALE);
		const spy = vi.fn(deferred().fetcher);
		const later = frames.ensure('/r?sig=1', spy);
		expect(spy).not.toHaveBeenCalled(); // the batch is still coming
		frames.write({ a: '/r?sig=1', v: frames.stamp(), html: 'FROM-BATCH' });
		expect(await later).toBe('FROM-BATCH');
	});

	it('a forced fetch at a reserved address takes its place: the joiners wait on it, and the batch frame is what they get', async () => {
		frames.reserve('a');
		const joined = frames.ensure('a', deferred().fetcher);
		const forced = deferred('<p>refresh</p>');
		const refresh = frames.ensure('a', forced.fetcher, { force: true }); // a lake revalidates
		frames.write({ a: 'a', v: frames.stamp(), html: '<p>batch</p>' }); // the batch's part lands
		forced.resolve(); // (its stamp is older than the batch's part: not written)
		expect(await refresh).toBe('<p>batch</p>');
		expect(await joined).toBe('<p>batch</p>');
	});

	it('a forced fetch at a reserved address that fails fails the joiners it took on, and the batch end touches nothing', async () => {
		frames.reserve('a');
		const joined = frames.ensure('a', deferred().fetcher);
		const forced = deferred();
		const refresh = frames.ensure('a', forced.fetcher, { force: true });
		forced.reject(new Error('the refresh failed'));
		await expect(refresh).rejects.toThrow('the refresh failed');
		await expect(joined).rejects.toThrow('the refresh failed');
		frames.release('a'); // the batch ended without it
		const spy = vi.fn(deferred('OWN').fetcher);
		void frames.ensure('a', spy);
		expect(spy).toHaveBeenCalledTimes(1); // a binder now fetches on its own
	});

	it('a forced fetch that lands first settles the joiners of the reservation with its frame', async () => {
		frames.reserve('a');
		const joined = frames.ensure('a', deferred().fetcher);
		const forced = deferred('<p>refresh</p>');
		const refresh = frames.ensure('a', forced.fetcher, { force: true });
		forced.resolve();
		await refresh;
		const settled = await Promise.race([
			joined,
			new Promise((r) => setTimeout(() => r('still waiting'), 50))
		]);
		expect(settled).toBe('<p>refresh</p>');
	});

	it('release() is a no-op once the frame has landed', () => {
		frames.reserve('/r?sig=1');
		frames.write({ a: '/r?sig=1', v: frames.stamp(), html: 'HAVE-IT' });
		frames.release('/r?sig=1'); // must not clobber delivered content
		expect(frames.peek('/r?sig=1')?.html).toBe('HAVE-IT');
	});

	it('fail() is a no-op once the frame has landed: a joined binder gets the frame', async () => {
		frames.reserve('/r?sig=1');
		const joined = frames.ensure('/r?sig=1', vi.fn(deferred('OWN').fetcher));
		frames.write({ a: '/r?sig=1', v: frames.stamp(), html: 'HAVE-IT' });
		frames.fail('/r?sig=1', new Error('status 503'));
		expect(await joined).toBe('HAVE-IT');
		expect(frames.peek('/r?sig=1')?.html).toBe('HAVE-IT');
	});

	it('reserve() is a no-op when content or a fetch is already present', () => {
		frames.write({ a: '/have', v: frames.stamp(), html: 'x' });
		frames.reserve('/have'); // has content — nothing to reserve
		const spy = vi.fn(deferred('Y').fetcher);
		void frames.ensure('/have', spy);
		expect(spy).not.toHaveBeenCalled(); // still served from content, not a stray reservation fetch
	});
});
