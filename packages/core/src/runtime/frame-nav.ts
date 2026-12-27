import { buggify, clock, net, rootLife, STALE, tasks, type MachineGraph } from '@ogygia/machine';
import type { Life } from '@ogygia/machine';
import { graph } from '@ogygia/machine';
import { lru, registry } from '@ogygia/machine';
import { bug } from 'anumana/code';
import { group_batches } from '../batches.ts';
import { frameAddress } from '../frame.ts';
import { stream } from '../policies.ts';
import { fail, is_idle, reserve, release, stamp, write } from './frame-store.ts';
import { is_allowed_region_endpoint, vouch_region_answer } from './html-sink.ts';
import { RegionAnswerLater, retry_after_ms } from './region-endpoint-url.ts';
import { runtime_session } from './session.ts';
import { emit as dt_emit } from '../events/bus.ts';
import { OG_LEN, OGYGIA_SLOT } from '../wire-markup.ts';
import { holeAnswered, holeBatchMissed } from 'ogygia:boot/hooks';
import { VIEW_HEADER, view_id } from './view-id.ts';
const VIEWS = typeof __OGYGIA_VIEWS__ !== 'undefined' ? __OGYGIA_VIEWS__ : false;

const DEVTOOLS = typeof __OGYGIA_DEVTOOLS__ !== 'undefined' ? __OGYGIA_DEVTOOLS__ : false;
const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);
let batch_seq = 0;

const batched = lru<string, { left: number; at: number; size: number }>({
	name: 'batched hole timings',
	max: 64
});

/** How the batch that carried `endpoint` timed it, or undefined (it rode no batch). */
export function batch_times(
	endpoint: string
): { left: number; at: number; size: number } | undefined {
	return batched.get(endpoint);
}

const STREAM_DONE_SLOT = '__ogygia_done__';
const OPEN = `<template ${OGYGIA_SLOT}="`;
const LEN = `" ${OG_LEN}="`;
const CLOSE = '</template>';

type Parcel = { slot: string; html: string; end: number };

/**
 * The next whole parcel in `buf` from `from` (server/stream-regions.ts), or `null` when it has not
 * fully arrived yet. A plain parcel ends at the first `</template>` (the server length-frames any
 * answer carrying one of its own); a length-framed one is exactly `data-og-len` characters.
 */
export function read_parcel(buf: string, from: number): Parcel | null {
	for (;;) {
		const open = buf.indexOf(OPEN, from);
		if (open === -1) return null;
		const slot_at = open + OPEN.length;
		const quote = buf.indexOf('"', slot_at);
		if (quote === -1) return null;
		const slot = buf.slice(slot_at, quote);
		if (buf.startsWith('">', quote)) {
			const close = buf.indexOf(CLOSE, quote + 2);
			if (close === -1) return null;
			return { slot, html: buf.slice(quote + 2, close), end: close + CLOSE.length };
		}
		from = slot_at;
		if (!buf.startsWith(LEN, quote)) {
			if (buf.length - quote < LEN.length) return null;
			continue;
		}
		let i = quote + LEN.length;
		let len = 0;
		for (let c = buf.charCodeAt(i); c >= 48 && c <= 57; c = buf.charCodeAt(++i))
			len = len * 10 + (c - 48);
		if (i + 2 > buf.length) return null;
		if (!buf.startsWith('">', i)) continue;
		const start = i + 2;
		const end = start + len + CLOSE.length;
		if (end > buf.length) return null;
		return { slot, html: buf.slice(start, start + len), end };
	}
}

const STALL_MS = stream.deadline;

const reading = registry.keyed<string, (visit: Life) => void>();

const batch_stream = $machine<{ sending: {}; reading: {}; stalled: {} }>()({
	name: 'batch-stream',
	initial: 'sending',
	steps: {
		sending: ['reading', 'stalled'],
		reading: ['reading', 'stalled'],
		stalled: []
	},
	after: {
		sending: { ms: STALL_MS, to: 'stalled' },
		reading: { ms: STALL_MS, to: 'stalled' }
	}
});

/** The batch stream's machine as data (test/machine-steps.test.ts holds each step to where it is
 *  taken). */
export function batch_stream_graph(): MachineGraph {
	return graph(batch_stream);
}

function sigOf(endpoint: string): string | null {
	const q = endpoint.indexOf('?');
	return q === -1 ? null : new URLSearchParams(endpoint.slice(q + 1)).get('sig');
}

/**
 * Stream a batch of region calls into the frame store. Endpoints must share an endpoint path, read
 * here off the first URL: `send_batches` groups them so (#987). Frames apply as they land; the
 * promise resolves when the response ends, however it ends: called off with its visit, stalled,
 * refused, or failed (the request or the body breaking off) is never a rejection.
 *
 * `visit`: the scope of the page whose holes these are (the page on screen by default; a navigation
 * hands the next page's, runtime/session.ts `PageVisit`). The batch belongs to every page whose
 * holes it carries: a navigation to a page that wants them holds it on, and it stops the request
 * and lets go of its body once each such page has ended. Every other end lets go of the body too
 * (the end mark, a stall, a refusal), and the holes it did not carry fetch on their own, but for a
 * server error or a 429 to the whole batch: that is each hole's own try failing, and they wait for
 * the page's next try together (./hole-retries.ts), not each asking at once on its own (#2371).
 *
 * `page`: the page the holes are for, sent as the request's referrer, which is how the server knows
 * the page a hole renders for (server/render-page.ts `page_url_of`). A navigation's batch leaves
 * before its swap, from the page being left: it names its destination (#995).
 *
 * `started`: the batch's request when the page's head already sent it (../early-holes.ts, the same
 * request this sends: test/browser/early-holes.test.ts), and `at`, when it left (`clock.mono()`'s
 * clock: the head stamps the browser's `performance.now()`, which the real clock port's `mono()`
 * is, so a stepped clock, a sim's or a test's, times a head batch wrong). It is read as if sent
 * here, timed from when it left, and its controller is the batch's: whatever ends the batch
 * cancels it.
 */
export async function streamFrames(
	endpoints: string[],
	kind: 'page' | 'nav' = 'nav',
	visit: Life = runtime_session.visit.scope,
	page?: string,
	started?: { response: Promise<Response>; controller: AbortController; at: number }
): Promise<void> {
	const first = endpoints[0] ?? '';
	const q = first.indexOf('?');
	const path = q === -1 ? first : first.slice(0, q);
	if (!endpoints.length || !is_allowed_region_endpoint(path)) {
		started?.controller.abort();
		return;
	}

	const bySig = new Map<string, { a: string; v: number }>();
	const endpoint_of = DEVTOOLS || holeAnswered ? new Map<string, string>() : null;
	const reserved: string[] = [];
	for (const e of endpoints) {
		const s = sigOf(e);
		if (s) {
			const a = frameAddress(e);
			bySig.set(s, { a, v: stamp() });
			endpoint_of?.set(s, e);
			reserved.push(a);
			reserve(a);
		}
	}
	const batch = DEVTOOLS ? ++batch_seq : 0;
	if (DEVTOOLS)
		dt_emit(
			{
				domain: 'runtime',
				name: 'region.batch.sent',
				batch,
				kind,
				endpoints: endpoints.slice()
			},
			started?.at
		);
	const left = holeAnswered ? (started?.at ?? clock.mono()) : 0;
	let delivered = 0;
	let status = 0;
	let refused: 'redirected' | 'document' | undefined;
	let final_url: string | undefined;
	const stream = $machine.$run(batch_stream);
	const batch_scope = rootLife();
	const holders = new Set<Life>();
	let called_off = false;
	const hold = (page: Life): void => {
		if (page.closed || batch_scope.closed || holders.has(page)) return;
		const held = page.child();
		holders.add(page);
		held.defer(() => {
			holders.delete(page);
			if (holders.size !== 0 || batch_scope.closed) return;
			called_off = true;
			batch_scope.close();
		});
		batch_scope.defer(() => held.close());
	};
	hold(visit);
	if (holders.size === 0) {
		called_off = true;
		batch_scope.close();
	}
	for (const a of reserved) reading.set(a, hold, batch_scope);
	batch_scope.defer(() => stream.stop());
	if (started) batch_scope.defer(() => started.controller.abort());
	// oxlint-disable-next-line ogygia/no-silent-failures -- a machine's wait never rejects
	void stream.$wait('stalled').then((s) => s !== STALE && batch_scope.close());

	try {
		let res: Response;
		try {
			if (RULES && buggify.fires('batch.fetch-fails')) throw new TypeError('Failed to fetch');
			res = $await(
				stream.visit().task(
					() =>
						started?.response ??
						net.fetch(path, {
							method: 'POST',
							credentials: 'same-origin',
							headers: VIEWS
								? { 'content-type': 'application/json', [VIEW_HEADER]: view_id() }
								: { 'content-type': 'application/json' },
							body: JSON.stringify(endpoints),
							...(page !== undefined ? { referrer: page } : {}),
							signal: batch_scope.signal
						})
				)
			);
			// oxlint-disable-next-line ogygia/no-silent-failures -- a network error: the finally releases the reservations, and the holes fetch on their own
		} catch {
			return;
		}
		if (RULES && buggify.fires('batch.refused')) res = new Response('busy', { status: 503 });
		stream.$go('reading');
		status = res.status;
		if ((DEVTOOLS || holeBatchMissed) && res.redirected) {
			refused = 'redirected';
			final_url = res.url;
		}
		if (!res.ok || !res.body) {
			// oxlint-disable-next-line ogygia/no-silent-failures -- an answer not read: its cancel failing has nothing to stop
			void res.body?.cancel().catch(() => {});
			if (bug('refused_fails') ? res.status >= 400 : res.status >= 500 || res.status === 429) {
				const error =
					res.status === 429
						? new RegionAnswerLater(retry_after_ms(res), path)
						: new Error(`status ${res.status}`);
				for (const a of reserved)
					if (bug('error_misses')) release(a);
					else fail(a, error);
			}
			return;
		}

		const reader = res.body.getReader();
		// oxlint-disable-next-line ogygia/no-silent-failures -- the batch ended: a failed cancel has nothing left to stop
		batch_scope.defer(() => void reader.cancel().catch(() => {}));
		const decoder = new TextDecoder();
		let buffer = '';
		let parcels = false;
		for (;;) {
			let read: ReadableStreamReadResult<Uint8Array>;
			if (bug('broke_rejects')) {
				if (RULES && buggify.fires('batch.body-breaks')) throw new TypeError('network error');
				read = $await(stream.visit().task(() => reader.read()));
			} else {
				try {
					if (RULES && buggify.fires('batch.body-breaks')) throw new TypeError('network error');
					read = $await(stream.visit().task(() => reader.read()));
					// oxlint-disable-next-line ogygia/no-silent-failures -- the body broke off, as a request can fail: the holes it still owes fetch on their own
				} catch {
					return;
				}
			}
			if (RULES && buggify.fires('batch.body-stalls')) return;
			const { done, value } = read;
			if (!bug('late_written') && batch_scope.closed) return;
			if (done) break;
			stream.$go('reading');
			buffer += decoder.decode(value, { stream: true });
			let consumed = 0;
			for (let p = read_parcel(buffer, 0); p; p = read_parcel(buffer, consumed)) {
				consumed = p.end;
				parcels = true;
				if (p.slot === STREAM_DONE_SLOT) return;
				const part = bug('wrong_slot')
					? [...bySig.values()][([...bySig.keys()].indexOf(p.slot) + 1) % bySig.size]
					: bySig.get(p.slot);
				if (part && RULES && buggify.fires('batch.part-lost')) continue;
				if (part) {
					if (holeAnswered) {
						const ep = endpoint_of!.get(p.slot)!;
						batched.set(ep, { left, at: clock.mono(), size: reserved.length });
					}
					const html = vouch_region_answer(path, res, p.html);
					if (html === null) return;
					write({ ...part, html });
					delivered++;
					if (DEVTOOLS)
						dt_emit({
							domain: 'runtime',
							name: 'region.batch.part',
							batch,
							endpoint: endpoint_of!.get(p.slot)!
						});
				}
			}
			if (consumed) buffer = buffer.slice(consumed);
		}
		if ((DEVTOOLS || holeBatchMissed) && !parcels && !refused) {
			refused = 'document';
			final_url = res.url;
		}
	} finally {
		if (bug('stall_strands')) {
			const stalled = stream.$kind === 'stalled';
			stream.stop();
			batch_scope.close();
			if (!stalled) for (const a of reserved) release(a);
		} else if (bug('abort_strands')) {
			stream.stop();
			batch_scope.close();
			if (!called_off) for (const a of reserved) release(a);
		} else {
			stream.stop();
			batch_scope.close();
			for (const a of reserved) release(a);
		}
		if (holeBatchMissed && delivered < reserved.length && !called_off)
			holeBatchMissed({
				sent: reserved.length,
				delivered,
				status,
				...(refused ? { refused, ...(final_url ? { finalUrl: final_url } : {}) } : {}),
				endpoints
			});
		if (DEVTOOLS)
			dt_emit({
				domain: 'runtime',
				name: 'region.batch.done',
				batch,
				sent: reserved.length,
				delivered,
				status,
				...(refused ? { refused, ...(final_url ? { final_url } : {}) } : {})
			});
	}
}

let queued: string[] | null = null;
let flushed: Promise<void> = Promise.resolve();

/**
 * THE PAGE'S HOLES, ONE REQUEST. Holes that start fetching together (the above-the-fold `visible`
 * ones fire in one observer callback; `idle` and media ones in one task) join here
 * and, at the end of that task, go out as ONE batch — reserved in the store first, so each hole's
 * own fetch then JOINS its address instead of starting a request. One request instead of N: one pass
 * through the app's handle chain (its session lookup, its auth) instead of N, and no per-hole slot in
 * the browser's own few-at-a-time gate. A lone hole goes out on its own (a GET, as before); so does
 * any hole the batch does not deliver (release → its fetch runs). Resolves when the batch is on its
 * way, never with its content.
 */
export function join_batch(endpoint: string): Promise<void> {
	if (!queued) {
		queued = [];
		flushed = new Promise<void>((resolve) =>
			tasks.micro(() => {
				const list = queued!;
				queued = null;
				try {
					gather(list);
				} finally {
					resolve();
				}
			})
		);
	}
	queued.push(endpoint);
	return flushed;
}

function gather(list: string[]): void {
	// oxlint-disable-next-line ogygia/no-silent-failures -- a batch settles on every end, called off or broken off (streamFrames), and its holes fall back to their own fetch
	void send_batches(list, 'page');
}

/**
 * THE BATCHES OF A SET OF HOLES, for the page's first holes (`join_batch`) and a navigation's alike
 * (frames.ts `stream`): grouped by the one rule (../batches.ts `group_batches`, the rule the
 * server groups a page's early holes by), among the holes whose address is idle. The holes that go
 * alone fetch on their own: test/browser/hole-batch.test.ts (#917, #987). Each batch names `page`,
 * the page its holes are for (`streamFrames`, #995). Resolves when every batch's response ended.
 */
export function send_batches(
	list: readonly string[],
	kind: 'page' | 'nav',
	visit: Life = runtime_session.visit.scope,
	page?: string
): Promise<unknown> {
	for (const e of list) reading.get(frameAddress(e))?.(visit);
	const { batches } = group_batches(list, (_, address) => is_idle(address));
	return Promise.all(batches.map((batch) => streamFrames(batch, kind, visit, page)));
}
