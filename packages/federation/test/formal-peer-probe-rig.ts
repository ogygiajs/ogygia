/**
 * THE PEER PROBE RIG (internal/notes/FORMAL.md, "Rigs"): the real `probe_peer` (behind
 * `probePeer`), driven along every step of the design PeerProbe
 * (internal/formal/designs/PeerProbe.tla).
 *
 * A probe is a call of `probe_peer` on `http://peer.test` with a timeout and a signal of the rig's.
 * Each GET is a `fetch` the rig holds until the design's step answers it with a status (a redirect
 * is a 302 with a location), rejects it as a dropped connection (`TypeError`), or leaves it out for
 * good (it hangs). A catalog answered 200 carries a body the rig holds too, until the step gives it
 * (a catalog, JSON that is not one, text that is not JSON) or errors it partway (`TypeError`), or
 * leaves it open. An abort of a GET's signal rejects the GET out with its reason, and errors a body
 * not yet read whole, as a platform `fetch` does. The realm's timers are the rig's (`Timers`), so
 * the timeout fires only on the design's step.
 *
 * After each step the code's microtasks run out, and the rig compares each GET's sends and whether
 * one is out, whether the catalog's body is being read, the timers pending, the listeners on the
 * caller's signal, and what the probe settled with (its pages and catalog, the signal's own reason,
 * or another error) with the design.
 */
import { probe_peer, type PeerProbeRead } from '../src/peer-probe.ts';
import { settle, Timers, walk_all, type Plan, type State } from '../../machine/test/formal-rig.ts';

export {
	rig_bug_plan,
	rig_clean_plans,
	rig_plan,
	told,
	type Plan
} from '../../machine/test/formal-rig.ts';

export const NAME = 'PeerProbe';

const ORIGIN = 'http://peer.test';
const TIMEOUT_MS = 1000;
const GETS = ['page', 'catalog'] as const;
type Get = (typeof GETS)[number];

type S = {
	called: boolean;
	aborted: boolean;
	first: boolean;
	wire: Record<Get, string>;
	get: Record<Get, string>;
	asks: Record<Get, number>;
	body: string;
	timer: string;
	listening: boolean;
	settled: string;
	pages: string;
	catalog: string;
};

const STATUS: Readonly<Record<string, number>> = {
	s401: 401,
	s200: 200,
	s404: 404,
	s302: 302,
	s500: 500
};

/** What the probe's `pages` says for the design's `pages`. */
const pages_of = (p: string): string | number => STATUS[p] ?? p;

type Kind =
	| 'probe'
	| 'abort'
	| 'answer'
	| 'drop'
	| 'hang'
	| 'redirect_again'
	| 'body_hangs'
	| 'body'
	| 'fire';

/** The step from `s` to `t`, the GET it is of, and what it gives. */
function step_of(s: S, t: S): { kind: Kind; g: Get | ''; what: string } {
	if (!s.called && t.called) return { kind: 'probe', g: '', what: '' };
	if (!s.aborted && t.aborted) return { kind: 'abort', g: '', what: '' };
	for (const g of GETS) {
		if (s.wire[g] !== t.wire[g]) {
			const w = t.wire[g];
			if (w === 'null') return { kind: 'drop', g, what: '' };
			if (w === 'hung') return { kind: 'hang', g, what: '' };
			return { kind: 'answer', g, what: w };
		}
		if (s.asks[g] !== t.asks[g]) return { kind: 'redirect_again', g, what: 's302' };
	}
	if (s.body === 'out' && t.body === 'hung') return { kind: 'body_hangs', g: '', what: '' };
	if (s.timer === 'set' && t.timer === 'fired') return { kind: 'fire', g: '', what: '' };
	if (s.body === 'out' && t.body !== 'out') return { kind: 'body', g: '', what: t.body };
	return { kind: 'fire', g: '', what: '' };
}

export const describe_step = (a: State, b: State): string => {
	const { kind, g, what } = step_of(a as unknown as S, b as unknown as S);
	switch (kind) {
		case 'probe':
			return 'the app calls the probe';
		case 'abort':
			return "the caller's signal aborts";
		case 'answer':
			return `the ${g} GET is answered ${STATUS[what]}`;
		case 'redirect_again':
			return `the ${g} GET is answered 302`;
		case 'drop':
			return `the ${g} GET's connection drops`;
		case 'hang':
			return `the ${g} GET never answers`;
		case 'body_hangs':
			return "the catalog's body never ends";
		case 'body':
			return `the catalog's body is read: ${what}`;
		default:
			return "the probe's time runs out";
	}
};

/** A GET the probe sent, held until the rig answers it. */
type Held = {
	g: Get;
	settled: boolean;
	resolve: (r: Response) => void;
	reject: (e: unknown) => void;
};

/** The catalog's body, held until the rig gives it. */
type Body = {
	stream: ReadableStream<Uint8Array>;
	control: ReadableStreamDefaultController<Uint8Array>;
	ended: boolean;
};

const BODIES: Readonly<Record<string, string>> = {
	catalog: JSON.stringify({ names: ['card'], widgets: { card: { props: ['id'] } } }),
	other: JSON.stringify({ names: 'card' }),
	notjson: '<!doctype html><p>not a catalog'
};

/** Walks `path` of `plan`; what differed, or null. */
async function walk(states: S[], path: number[]): Promise<string | null> {
	const walk_states = path.map((i) => states[i]!);
	const timers = new Timers();
	const real_fetch = globalThis.fetch;
	const held: Held[] = [];
	let body = null as Body | null;
	const caller = new AbortController();
	const reason = new Error('formal rig: the caller aborted');
	const listeners = new Set<unknown>();
	const add = caller.signal.addEventListener.bind(caller.signal);
	const remove = caller.signal.removeEventListener.bind(caller.signal);
	caller.signal.addEventListener = ((type: string, fn: unknown, options?: unknown) => {
		if (type === 'abort') listeners.add(fn);
		add(type, fn as EventListener, options as AddEventListenerOptions);
	}) as typeof caller.signal.addEventListener;
	caller.signal.removeEventListener = ((type: string, fn: unknown, options?: unknown) => {
		if (type === 'abort') listeners.delete(fn);
		remove(type, fn as EventListener, options as EventListenerOptions);
	}) as typeof caller.signal.removeEventListener;
	let result: { ok: true; read: PeerProbeRead } | { ok: false; error: unknown } | null = null;
	timers.install();
	globalThis.fetch = ((input: URL | string, init: RequestInit) => {
		const url = new URL(String(input));
		const g: Get = url.pathname.endsWith('__catalog') ? 'catalog' : 'page';
		const signal = init.signal!;
		return new Promise<Response>((resolve, reject) => {
			const h: Held = {
				g,
				settled: false,
				resolve: (r) => {
					h.settled = true;
					resolve(r);
				},
				reject: (e) => {
					h.settled = true;
					reject(e);
				}
			};
			signal.addEventListener('abort', () => {
				if (!h.settled) h.reject(signal.reason);
				if (g === 'catalog' && body !== null && !body.ended) {
					body.ended = true;
					body.control.error(signal.reason);
				}
			});
			held.push(h);
		});
	}) as typeof fetch;
	const out = (g: Get) => held.filter((h) => h.g === g && !h.settled).at(-1);
	const answer = (g: Get, status: number) => {
		const h = out(g);
		if (h === undefined) throw new Error(`formal rig: no ${g} GET is out`);
		if (status === 302) {
			h.resolve(
				new Response(null, { status: 302, headers: { location: 'http://elsewhere.test/' } })
			);
			return;
		}
		if (g === 'catalog' && status === 200) {
			let control!: ReadableStreamDefaultController<Uint8Array>;
			const stream = new ReadableStream<Uint8Array>({ start: (c) => void (control = c) });
			body = { stream, control, ended: false };
			h.resolve(new Response(stream, { status }));
			return;
		}
		h.resolve(new Response(BODIES.catalog, { status }));
	};
	try {
		const check = (t: S): string | null => {
			for (const g of GETS) {
				const sent = held.filter((h) => h.g === g).length;
				if (sent !== t.asks[g])
					return `the ${g} GET was sent ${sent} times in the code, ${t.asks[g]} in the design`;
				const is_out = out(g) !== undefined;
				const want = t.get[g] === 'out' || t.get[g] === 'hung';
				if (is_out !== want)
					return `the ${g} GET is ${is_out ? '' : 'not '}out in the code, ${want ? '' : 'not '}in the design`;
			}
			const reading = body !== null && body.stream.locked && !body.ended;
			const want_reading = t.body === 'out' || t.body === 'hung';
			if (reading !== want_reading)
				return `the catalog's body is ${reading ? '' : 'not '}being read in the code, ${want_reading ? '' : 'not '}in the design`;
			const pending = timers.pending().length;
			const want_timer = t.timer === 'set' ? 1 : 0;
			if (pending !== want_timer)
				return `${pending} timers are pending in the code, ${want_timer} in the design`;
			const want_listening = t.listening ? 1 : 0;
			if (listeners.size !== want_listening)
				return `${listeners.size} listeners are on the caller's signal in the code, ${want_listening} in the design`;
			if (t.settled === 'no') {
				if (result !== null) return 'the probe settled in the code, not in the design';
				return null;
			}
			if (result === null)
				return `the probe has not settled in the code, it ${t.settled}s in the design`;
			if (t.settled === 'answer') {
				if (!result.ok)
					return `the probe rejected with ${String(result.error)} in the code, it answers in the design`;
				const { probe } = result.read;
				if (probe.origin !== ORIGIN) return `the probe names ${probe.origin}`;
				if (probe.pages !== pages_of(t.pages))
					return `the probe's pages is ${probe.pages} in the code, ${pages_of(t.pages)} in the design`;
				const listed = probe.catalog !== null;
				if (listed !== (t.catalog === 'listed'))
					return `the probe's catalog is ${listed ? 'listed' : 'null'} in the code, ${t.catalog} in the design`;
				return null;
			}
			if (result.ok) return `the probe answered in the code, it ${t.settled}s in the design`;
			const by_abort = result.error === reason;
			if (by_abort !== (t.settled === 'abort'))
				return `the probe rejected with ${String(result.error)} in the code, ${t.settled === 'abort' ? "the signal's reason" : 'another error'} in the design`;
			return null;
		};
		await settle();
		const start = check(walk_states[0]!);
		if (start !== null) return `as it starts: ${start}`;
		for (let i = 1; i < walk_states.length; i++) {
			const s = walk_states[i - 1]!;
			const t = walk_states[i]!;
			const at = `step ${i} (${describe_step(s as unknown as State, t as unknown as State)})`;
			const { kind, g, what } = step_of(s, t);
			switch (kind) {
				case 'probe':
					probe_peer(ORIGIN, { timeout: TIMEOUT_MS, signal: caller.signal }).then(
						(read) => void (result = { ok: true, read }),
						(error: unknown) => void (result = { ok: false, error })
					);
					break;
				case 'abort':
					caller.abort(reason);
					listeners.clear();
					break;
				case 'answer':
				case 'redirect_again':
					answer(g as Get, STATUS[what]!);
					break;
				case 'drop': {
					const h = out(g as Get);
					if (h === undefined) return `${at}: no ${g} GET is out in the code`;
					h.reject(new TypeError('fetch failed'));
					break;
				}
				case 'hang':
				case 'body_hangs':
					break;
				case 'body': {
					if (body === null || body.ended) return `${at}: no catalog body is open in the code`;
					body.ended = true;
					if (what === 'cut') body.control.error(new TypeError('terminated'));
					else {
						body.control.enqueue(new TextEncoder().encode(BODIES[what]!));
						body.control.close();
					}
					break;
				}
				default: {
					const timer = timers.pending()[0];
					if (timer === undefined) return `${at}: no timer is pending in the code`;
					if (timer.ms !== TIMEOUT_MS)
						return `${at}: the code's timer waits ${timer.ms} ms, the probe's timeout is ${TIMEOUT_MS} ms`;
					timers.fire(timer);
				}
			}
			await settle();
			const d = check(t);
			if (d !== null) return `${at}: ${d}`;
		}
		return null;
	} catch (e) {
		return `a step threw: ${e instanceof Error ? e.stack : String(e)}`;
	} finally {
		globalThis.fetch = real_fetch;
		timers.uninstall();
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export function walks(
	drawn: { readonly states: readonly object[]; readonly walks: readonly (readonly number[])[] },
	stop_at_first: boolean
): Promise<string[]> {
	const plan = drawn as unknown as Plan;
	const states = plan.states as unknown as S[];
	return walk_all(NAME, plan, (path) => walk(states, path), describe_step, stop_at_first);
}
