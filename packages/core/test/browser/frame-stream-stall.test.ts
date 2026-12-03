// A BATCH STREAM THAT STOPS SENDING (runtime/frame-nav.ts `streamFrames`). A navigation or a page's
// holes reserve their addresses and join one streamed response; each joined hole waits for its part.
// A stream that sends one part and then goes quiet (a proxy holding the connection, a server stuck on
// one render) must not hold the others on their fallback forever: once it has been quiet long enough
// their reservations fail, and each hole fetches on its own.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { observe } from '@ogygia/machine';
import { streamFrames } from '../../src/runtime/frame-nav.ts';
import { _reset, ensure } from '../_frames.ts';
import { frameAddress } from '../../src/frame.ts';
import { build_parcel, done_parcel } from '../../src/server/stream-regions.ts';
import * as policies from '../../src/policies.ts';
import { hear, hear_none } from '../_hooks.ts';

const ep = (sig: string) => `/__ogygia__?id=bbbbbbbbbbbb&props=${sig}&exp=9999999999&sig=${sig}`;

/** A batch answer that sends `first` and then nothing, ever (the connection stays open). */
function stall_after(first: string) {
	vi.spyOn(window, 'fetch').mockImplementation(
		async () =>
			new Response(
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(new TextEncoder().encode(first));
					}
				}),
				{ status: 200, headers: { 'content-type': 'text/html' } }
			)
	);
}

// (the machine's timers end through clearInterval, one handle space with setTimeout: a fake
// setTimeout whose clearInterval is real is never ended, and an old state's timer fires later)
const FAKED: ('setTimeout' | 'clearTimeout' | 'setInterval' | 'clearInterval')[] = [
	'setTimeout',
	'clearTimeout',
	'setInterval',
	'clearInterval'
];

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	_reset();
});

describe('a stalled batch stream', () => {
	it('sends one frame and stalls: the hole it carried has it, the others fail and fetch on their own', async () => {
		vi.useFakeTimers({ toFake: FAKED });
		stall_after(build_parcel('s1', '<p>one</p>'));
		const own = vi.fn(async () => 'own');
		const steps: string[] = [];
		const off = observe((name, from, to) => {
			if (name === 'batch-stream') steps.push(`${from?.kind} -> ${to?.kind}`);
		});
		let outcome = 'waiting';
		try {
			void streamFrames([ep('s1'), ep('s2')]);
			// (both reserved at once: their fetches join the stream)
			const carried = ensure(frameAddress(ep('s1')), own);
			void ensure(frameAddress(ep('s2')), own).then(
				(html) => (outcome = String(html)),
				() => (outcome = 'failed')
			);
			expect(await carried).toBe('<p>one</p>');
			// a slow part is not cut short: a few quiet seconds are a server still rendering
			await vi.advanceTimersByTimeAsync(5_000);
			expect(outcome).toBe('waiting');
			expect(own).not.toHaveBeenCalled();
			// quiet for long: the stream is given up, and the hole it never carried fetches on its own
			await vi.advanceTimersByTimeAsync(policies.stream.deadline);
		} finally {
			off();
		}
		expect(outcome, 'the stalled stream let the waiting hole go').toBe('own');
		expect(own).toHaveBeenCalledTimes(1);
		expect(steps).toContain('reading -> stalled');
	});

	it('an answer that never starts: the stream is given up while sending, and its holes are let go', async () => {
		vi.useFakeTimers({ toFake: FAKED });
		let aborted = false;
		vi.spyOn(window, 'fetch').mockImplementation(
			(_url, init) =>
				new Promise<Response>((_, reject) =>
					init?.signal?.addEventListener('abort', () => {
						aborted = true;
						reject(new DOMException('aborted', 'AbortError'));
					})
				)
		);
		const steps: string[] = [];
		const off = observe((name, from, to) => {
			if (name === 'batch-stream') steps.push(`${from?.kind} -> ${to?.kind}`);
		});
		const own = vi.fn(async () => 'own');
		try {
			const ended = streamFrames([ep('s1'), ep('s2')]).then(
				() => 'ended',
				(err: unknown) => `rejected: ${String(err)}`
			);
			const outcomes = [ep('s1'), ep('s2')].map((e) =>
				ensure(frameAddress(e), own).then(
					() => 'answered',
					(err: { name?: string }) => err?.name ?? 'failed'
				)
			);
			// a few quiet seconds are a server still rendering
			await vi.advanceTimersByTimeAsync(5_000);
			expect(aborted).toBe(false);
			await vi.advanceTimersByTimeAsync(policies.stream.deadline);
			// (the holes it never carried fetch on their own)
			expect(await Promise.all(outcomes)).toEqual(['answered', 'answered']);
			expect(await ended, 'a batch given up while sending ends, never a rejection').toBe('ended');
		} finally {
			off();
		}
		expect(steps).toContain('sending -> stalled');
		expect(aborted, 'the request is aborted').toBe(true);
		expect(own).toHaveBeenCalledTimes(2);
	});

	it('quiet while the server looks its page up and then renders, within both deadlines: read to its end, no hole asks alone', async () => {
		vi.useFakeTimers({ toFake: FAKED });
		const slowest = policies.page_facts.deadline + policies.render.deadline - 1;
		let cancelled = false;
		vi.spyOn(window, 'fetch').mockImplementation(
			async () =>
				new Response(
					new ReadableStream<Uint8Array>({
						cancel() {
							cancelled = true;
						},
						start(controller) {
							setTimeout(() => {
								if (cancelled) return;
								controller.enqueue(
									new TextEncoder().encode(
										build_parcel('q1', '<p>q1</p>') +
											build_parcel('q2', '<p>q2</p>') +
											done_parcel()
									)
								);
								controller.close();
							}, slowest);
						}
					}),
					{ status: 200, headers: { 'content-type': 'text/html' } }
				)
		);
		const missed: unknown[] = [];
		hear({ holeBatchMissed: (e) => void missed.push(e) });
		const own = vi.fn(async () => 'own');
		try {
			const ended = streamFrames([ep('q1'), ep('q2')]);
			const answers = Promise.all([ep('q1'), ep('q2')].map((e) => ensure(frameAddress(e), own)));
			await vi.advanceTimersByTimeAsync(slowest + 1);
			await ended;
			expect(await answers).toEqual(['<p>q1</p>', '<p>q2</p>']);
		} finally {
			hear_none();
		}
		expect(own).not.toHaveBeenCalled();
		expect(missed).toEqual([]);
	});

	it('a batch given up while sending is reported missed with no answer status (0)', async () => {
		vi.useFakeTimers({ toFake: FAKED });
		vi.spyOn(window, 'fetch').mockImplementation(
			(_url, init) =>
				new Promise<Response>((_, reject) =>
					init?.signal?.addEventListener('abort', () =>
						reject(new DOMException('aborted', 'AbortError'))
					)
				)
		);
		const missed: { sent: number; delivered: number; status: number }[] = [];
		hear({ holeBatchMissed: (e) => void missed.push(e) });
		try {
			const ended = streamFrames([ep('s1'), ep('s2')]);
			for (const e of [ep('s1'), ep('s2')])
				void ensure(frameAddress(e), async () => 'own').catch(() => {}); // ok: only the report is checked
			await vi.advanceTimersByTimeAsync(policies.stream.deadline + 1);
			await ended;
		} finally {
			hear_none();
		}
		expect(missed).toEqual([expect.objectContaining({ sent: 2, delivered: 0, status: 0 })]);
	});
});
