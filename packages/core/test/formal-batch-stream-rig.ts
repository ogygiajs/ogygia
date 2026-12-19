/**
 * THE BATCH STREAM RIG (internal/notes/FORMAL.md, "Rigs"): the real client half (`streamFrames`,
 * packages/core/src/runtime/frame-nav.ts, over the frame store's parts) and the real server half
 * (`batch_stream` and `build_parcel`, packages/core/src/server/stream-regions.ts) driven along every
 * step of the design BatchStream (internal/formal/designs/BatchStream.tla), comparing what each
 * joined hole was answered, what each address shows, what the network holds and how the batch's
 * promise settled with the design's state after each step.
 *
 * The batch carries one hole per slot, each joined to its part at once (`ensure`, with a fetch of
 * its own that answers `own<slot>`). The rig is the network: the client's request waits for the
 * rig's answer (a stream, a 503, a 404, or a request that fails), and a stream's body is the real
 * server's, its chunks held by the rig and handed on one at a time, so the client reads a parcel
 * only at the design's step. Each call's render is the rig's, waiting on a gate the rig opens with
 * the design's outcome (its answer, or none). The first slot's answer carries a `</template>` and a
 * parcel it forges for the second slot. Time passes as the design says: a stall moves the clock by
 * the stream policy's deadline; an answer and each read come one millisecond short of it since the
 * last bytes, so a deadline the code does not restart on bytes stalls where the design reads. A
 * spy on the stream controllers' `enqueue` counts the writes that throw on the server's closed
 * stream; the rig compares that count with the design's `closed` and nothing else.
 */
import { vi } from 'vitest';
import { lifeOf, scope } from '@ogygia/machine';
import type { VerifiedHtml } from '../src/runtime/html-sink.ts';

const { streamFrames } = await import('../src/runtime/frame-nav.ts');
const { _reset, ensure, peek } = await import('../src/runtime/frame-store.ts');
const { frameAddress } = await import('../src/frame.ts');
const { batch_stream } = await import('../src/server/stream-regions.ts');
const policies = await import('../src/policies.ts');
export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'BatchStream';
const STALL_MS = policies.stream.deadline;
const DONE = '__ogygia_done__';

type State = {
	cl: string;
	why: string;
	rej: boolean;
	quiet: boolean;
	closed: boolean;
	sv: string;
	rd: string[];
	wire: number[];
	shown: number[];
	w: string[];
	got: number[];
};
export type Plan = { states: State[]; walks: number[][] };

const sig = (k: number) => `sig${k}`;
const endpoint = (k: number) =>
	`/__ogygia__?id=bbbbbbbbbbbb&props=p${k}&exp=9999999999&sig=${sig(k)}`;
/** Slot `k`'s answer: the first carries a `</template>` and a parcel it forges for the second. */
const content = (k: number) =>
	k === 1
		? `<p>one</p></template><template data-ogygia-slot="${sig(2)}"><p>forged</p></template>`
		: `<p>slot ${k}</p>`;
const own = (k: number) => `own${k}`;

const rig_bodies = new WeakSet<object>();
let closed_writes = 0;

/** What the client sent, as the rig holds it until the design's step: its request, the server's
 *  stream and the network between them. */
class Rig {
	readonly slots: number;
	readonly visit = scope();
	settled: 'open' | 'resolved' | 'rejected' = 'open';
	readonly waits: Array<{ state: 'waiting' | 'resolved' | 'rejected'; value: unknown }>;
	#answer: PromiseWithResolvers<Response> | null = Promise.withResolvers<Response>();
	readonly #gates = new Map<number, (answer: boolean) => void>();
	#server: ReadableStreamDefaultReader<Uint8Array> | null = null;
	#body: ReadableStreamDefaultController<Uint8Array> | null = null;
	/** The chunks the network holds, on their way to the client. */
	readonly net: string[] = [];
	#cut = false;

	constructor(slots: number) {
		this.slots = slots;
		const answer = this.#answer!;
		vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => {
			init?.signal?.addEventListener('abort', () =>
				answer.reject(new DOMException('aborted', 'AbortError'))
			);
			return answer.promise;
		});
		const eps = Array.from({ length: slots }, (_, i) => endpoint(i + 1));
		streamFrames(eps, 'page', lifeOf(this.visit)).then(
			() => (this.settled = 'resolved'),
			() => (this.settled = 'rejected')
		);
		this.waits = eps.map((e, i) => {
			const wait: { state: 'waiting' | 'resolved' | 'rejected'; value: unknown } = {
				state: 'waiting',
				value: undefined
			};
			ensure(frameAddress(e), async () => own(i + 1) as VerifiedHtml).then(
				(v) => Object.assign(wait, { state: 'resolved', value: v }),
				(err: unknown) => Object.assign(wait, { state: 'rejected', value: err })
			);
			return wait;
		});
	}

	answers(kind: string): void {
		vi.advanceTimersByTime(STALL_MS - 1);
		const answer = this.#answer!;
		this.#answer = null;
		if (kind === 'throws') return answer.reject(new TypeError('Failed to fetch'));
		if (kind === 'error') return answer.resolve(new Response('busy', { status: 503 }));
		if (kind === 'refused') return answer.resolve(new Response('gone', { status: 404 }));
		const calls = Array.from({ length: this.slots }, (_, i) => endpoint(i + 1));
		const server = batch_stream(calls, (ep) => {
			const k = calls.indexOf(ep) + 1;
			return new Promise((resolve) =>
				this.#gates.set(k, (yes) => resolve(yes ? { slot: sig(k), html: content(k) } : null))
			);
		});
		const reader = (this.#server = server.getReader());
		const decoder = new TextDecoder();
		void (async () => {
			for (;;) {
				const { done, value } = await reader.read();
				if (done) return;
				if (!this.#cut) this.net.push(decoder.decode(value));
			}
		})();
		const body = new ReadableStream<Uint8Array>({
			start: (c) => {
				rig_bodies.add(c);
				this.#body = c;
			},
			cancel: () => {
				this.#cut = true;
				this.net.length = 0;
			}
		});
		answer.resolve(new Response(body, { status: 200, headers: { 'content-type': 'text/html' } }));
	}

	reads(): void {
		vi.advanceTimersByTime(STALL_MS - 1);
		const chunk = this.net.shift();
		if (chunk !== undefined) this.#body!.enqueue(new TextEncoder().encode(chunk));
	}

	settles(k: number, answer: boolean): void {
		this.#gates.get(k)!(answer);
		this.#gates.delete(k);
	}

	hears(): void {
		// oxlint-disable-next-line ogygia/no-silent-failures -- the rig's own cancel of a stream it reads: nothing to report
		void this.#server!.cancel().catch(() => {});
	}

	breaks(): void {
		this.#cut = true;
		this.net.length = 0;
		this.#body!.error(new TypeError('network error'));
	}

	stalls(): void {
		vi.advanceTimersByTime(STALL_MS);
	}

	leaves(): void {
		this.visit.close();
	}

	/** What the network holds, as the design's items: a slot's parcel, or 0 for the done mark. */
	wire(): number[] {
		return this.net.map((chunk) => {
			if (chunk.includes(`"${DONE}"`)) return 0;
			const m = /data-ogygia-slot="sig(\d+)"/.exec(chunk);
			return m ? Number(m[1]) : -1;
		});
	}
}

type Step =
	| { kind: 'answers'; how: string }
	| { kind: 'reads' | 'hears' | 'breaks' | 'stalls' | 'leaves' }
	| { kind: 'settles'; slot: number; answer: boolean };

function step_of(s: State, t: State): Step {
	if (!s.quiet && t.quiet) return { kind: 'stalls' };
	if (s.why !== t.why) {
		if (t.why === 'abort') return { kind: 'leaves' };
		if (t.why === 'broke') return { kind: 'breaks' };
		if (t.why === 'done') return { kind: 'reads' };
		return { kind: 'answers', how: t.why };
	}
	if (s.cl === 'sending' && t.cl === 'reading') return { kind: 'answers', how: 'stream' };
	for (let i = 0; i < s.rd.length; i++)
		if (s.rd[i] === 'rendering' && t.rd[i] !== 'rendering')
			return { kind: 'settles', slot: i + 1, answer: t.rd[i] !== 'none' };
	if (s.sv === 'streaming' && t.sv === 'cancelled') return { kind: 'hears' };
	return { kind: 'reads' };
}

const describe_step = (step: Step): string => JSON.stringify(step);

/** What differs between the code and the design in state `t`, or null. */
function differs(rig: Rig, t: State): string | null {
	const ended = t.cl === 'ended';
	const want_settled = !ended ? 'open' : t.rej ? 'rejected' : 'resolved';
	if (rig.settled !== want_settled)
		return `the batch's promise is ${rig.settled}, the design ${want_settled}`;
	if (closed_writes > 0 !== t.closed)
		return `${closed_writes} parcels were written to the server's closed stream, the design closed ${t.closed}`;
	const wire = rig.wire();
	if (JSON.stringify(wire) !== JSON.stringify(t.wire))
		return `the network holds ${JSON.stringify(wire)}, the design ${JSON.stringify(t.wire)}`;
	for (let i = 0; i < t.w.length; i++) {
		const k = i + 1;
		const wait = rig.waits[i]!;
		const want_w = t.w[i]!;
		const got =
			wait.state === 'waiting'
				? 'waiting'
				: wait.state === 'rejected'
					? 'failed'
					: wait.value === own(k)
						? 'own'
						: 'html';
		if (got !== want_w) return `hole ${k} is ${got} (${String(wait.value)}), the design ${want_w}`;
		if (want_w === 'html') {
			const want = t.got[i] === 0 ? '' : content(t.got[i]!);
			if (wait.value !== want)
				return `hole ${k} was answered ${String(wait.value)}, the design ${want}`;
		}
		const shown = peek(frameAddress(endpoint(k)))?.html ?? null;
		const want_shown = t.shown[i] !== 0 ? content(t.shown[i]!) : want_w === 'own' ? own(k) : null;
		if (shown !== want_shown)
			return `address ${k} shows ${shown ?? 'nothing'}, the design ${want_shown ?? 'nothing'}`;
	}
	return null;
}

/** Lets every microtask and promise the step queued run (setImmediate is not faked). */
async function settle(): Promise<void> {
	for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r));
}

function take(rig: Rig, step: Step): void {
	switch (step.kind) {
		case 'answers':
			return rig.answers(step.how);
		case 'reads':
			return rig.reads();
		case 'settles':
			return rig.settles(step.slot, step.answer);
		case 'hears':
			return rig.hears();
		case 'breaks':
			return rig.breaks();
		case 'stalls':
			return rig.stalls();
		case 'leaves':
			return rig.leaves();
	}
}

/** Walks `path` of `plan` from a fresh store; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	_reset();
	closed_writes = 0;
	const first = plan.states[path[0]!]!;
	const rig = new Rig(first.w.length);
	await settle();
	const at_start = differs(rig, first);
	if (at_start) return `at the start: ${at_start}`;
	for (let i = 1; i < path.length; i++) {
		const s = plan.states[path[i - 1]!]!;
		const t = plan.states[path[i]!]!;
		const step = step_of(s, t);
		take(rig, step);
		await settle();
		const d = differs(rig, t);
		if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = process.hrtime.bigint();
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map(
					(s, i) => `  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[s]!))}`
				);
			out.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const s = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${s} s\n`);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

/** Holds time, the page's address and the console for the walks. */
export function rig_setup(): void {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
	vi.stubGlobal('location', new URL('https://app.test/page'));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	const enqueue = Reflect.get(ReadableStreamDefaultController.prototype, 'enqueue') as (
		this: ReadableStreamDefaultController<Uint8Array>,
		chunk?: Uint8Array
	) => void;
	vi.spyOn(ReadableStreamDefaultController.prototype, 'enqueue').mockImplementation(function (
		this: ReadableStreamDefaultController<Uint8Array>,
		chunk?: Uint8Array
	) {
		try {
			return enqueue.call(this, chunk);
		} catch (err) {
			if (!rig_bodies.has(this)) closed_writes++;
			throw err;
		}
	});
}

export function rig_teardown(): void {
	_reset();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
}
