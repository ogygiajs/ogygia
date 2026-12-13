/**
 * THE PEER ENDPOINT RIG (internal/notes/FORMAL.md, "Rigs"): the real hole of this app's that
 * forwards to one of a peer's own region endpoints (`serve_federation` on a hole the shell signed,
 * kind `endpoint`, over `PeerHandle.endpoint`), driven along every step of the design PeerEndpoint
 * (internal/formal/designs/PeerEndpoint.tla).
 *
 * The app is a real federation, `shell`, with one peer, `dash`, on two origins. The hole is minted
 * by the shell's own signer, and the browser's ask is a call of `serve_federation` with a request
 * whose signal the rig holds: the visitor leaving is that signal aborting. Each ask of the peer is a
 * `fetch` the rig holds until the design's step answers it: 200 (with a body the rig holds until
 * the step gives it whole or errors it partway), 204, 403 with `x-ogygia-deny: expired`, 404, a
 * redirect, 500, or nothing (the ask's own timer, which must be the peer's 5 s, fired). An abort of
 * an ask's signal rejects it with its reason, and errors a body not yet read whole, as a platform
 * `fetch` does. Every answer but a 204 carries a body, so one the code neither reads nor lets go is
 * seen. The realm's timers are the rig's (`Timers`).
 *
 * After each step the code's microtasks run out, and the rig compares each origin's asks (a second
 * one a renewal, `renew=1`), whether an ask is out or a body is being read, how many answers were
 * neither read nor let go, and what the hole answered (200 with the region's HTML, 204, 502, or a
 * throw), with the design. Any message on the console is a difference.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { set_current_request } from '../../core/src/plugin/facts.ts';
import { federate } from '../src/federate.ts';
import { fed_app } from '../src/app.ts';
import { hole_url } from '../src/hole.ts';
import { current_federation, set_federation } from '../src/registry.ts';
import { install_federation, serve_federation } from '../src/serve.ts';
import fed_server from '../src/server.ts';
import type { Federation } from '../src/types.ts';
import {
	Said,
	settle,
	Timers,
	walk_all,
	type Plan,
	type State,
	type Timer
} from '../../machine/test/formal-rig.ts';

export {
	rig_bug_plan,
	rig_clean_plans,
	rig_plan,
	told,
	type Plan
} from '../../machine/test/formal-rig.ts';

startPlugin(fed_server, { name: '@ogygia/federation' });

export const NAME = 'PeerEndpoint';

/** How long each ask of the peer waits (the peer's `timeout`, 5000 ms by default). */
const TRY_MS = 5000;
const ORIGINS = ['http://dash1.test', 'http://dash2.test'];
const TARGET = '/__ogygia__?id=a&sig=s';
const HTML = '<p>later</p>';

install_federation(fed_app()!);
federate({ name: 'shell', peers: { dash: { origin: ORIGINS } } });
const shell: Federation = current_federation()!;
set_federation(null);

type S = {
	asked: boolean;
	left: boolean;
	at: number;
	try: string;
	asks: Record<string, number> | number[];
	expired: Record<string, boolean> | boolean[];
	ended: Record<string, string> | string[];
	loose: number;
	result: string;
};

type Kind = 'ask' | 'leave' | 'answer' | 'body';

/** What `by` holds for origin `o` (a function of 1..Origins comes as a list). */
const of = <T>(by: Record<string, T> | T[], o: number): T =>
	Array.isArray(by) ? by[o - 1]! : by[String(o)]!;

/** The step from `s` to `t`, and what it gives. */
function step_of(s: S, t: S): { kind: Kind; what: string } {
	if (!s.asked && t.asked) return { kind: 'ask', what: '' };
	if (!s.left && t.left) return { kind: 'leave', what: '' };
	if (s.try === 'reading')
		return { kind: 'body', what: of(t.ended, s.at) === 'whole' ? 'whole' : 'cut' };
	if (t.try === 'reading') return { kind: 'answer', what: 's200' };
	if (
		of(t.asks, s.at) > of(s.asks, s.at) ||
		(s.try === 'renew' && t.try === 'out' && t.at === s.at)
	)
		return { kind: 'answer', what: 's403x' };
	const ended = of(t.ended, s.at);
	return { kind: 'answer', what: ended === 's403' ? 's403x' : ended };
}

export const describe_step = (a: State, b: State): string => {
	const s = a as unknown as S;
	const { kind, what } = step_of(s, b as unknown as S);
	switch (kind) {
		case 'ask':
			return 'the browser asks the hole';
		case 'leave':
			return 'the visitor leaves';
		case 'body':
			return `the 200's body is ${what === 'whole' ? 'read whole' : 'cut off partway'}`;
		default:
			return `origin ${s.at}${s.try === 'renew' ? "'s renewal" : ''} answers ${what === 'none' ? 'nothing' : what}`;
	}
};

/** An ask the hole sent, held until the rig answers it. */
type Ask = {
	origin: number;
	renew: boolean;
	timer: Timer;
	settled: boolean;
	resolve: (r: Response) => void;
	reject: (e: unknown) => void;
};

/** A body the rig gave, and whether it ended. */
type Body = {
	res: Response;
	control: ReadableStreamDefaultController<Uint8Array>;
	ended: boolean;
};

const STATUS: Readonly<Record<string, number>> = {
	s200: 200,
	s403x: 403,
	s404: 404,
	s302: 302,
	s500: 500
};

/** Walks `path` of `plan`; what differed, or null. */
async function walk(states: S[], path: number[]): Promise<string | null> {
	const walk_states = path.map((i) => states[i]!);
	const timers = new Timers();
	const said = new Said();
	const real_fetch = globalThis.fetch;
	const asks: Ask[] = [];
	const bodies: Body[] = [];
	let reading = null as Body | null;
	const visitor = new AbortController();
	const hole = (() => {
		set_federation(shell);
		try {
			return hole_url({ peer: 'dash', kind: 'endpoint', target: TARGET, search: '' });
		} finally {
			set_federation(null);
		}
	})();
	const url = new URL(hole, 'http://shell.test');
	const request = new Request(url, { signal: visitor.signal });
	let result: { ok: true; status: number; html: string } | { ok: false; error: unknown } | null =
		null;
	const body_of = (status: number, headers: Record<string, string> = {}): Response => {
		let control!: ReadableStreamDefaultController<Uint8Array>;
		const stream = new ReadableStream<Uint8Array>({ start: (c) => void (control = c) });
		const res = new Response(stream, { status, headers });
		bodies.push({ res, control, ended: false });
		return res;
	};
	timers.install();
	said.install();
	globalThis.fetch = ((input: URL | string, init: RequestInit) => {
		const u = new URL(String(input));
		const signal = init.signal!;
		return new Promise<Response>((resolve, reject) => {
			const a: Ask = {
				origin: ORIGINS.indexOf(u.origin) + 1,
				renew: u.searchParams.get('renew') === '1',
				timer: timers.pending().at(-1)!,
				settled: false,
				resolve: (r) => {
					a.settled = true;
					resolve(r);
				},
				reject: (e) => {
					a.settled = true;
					reject(e);
				}
			};
			signal.addEventListener('abort', () => {
				if (!a.settled) a.reject(signal.reason);
				if (reading !== null && !reading.ended && asks.at(-1) === a) {
					reading.ended = true;
					reading.control.error(signal.reason);
				}
			});
			asks.push(a);
		});
	}) as typeof fetch;
	const out = () => asks.find((a) => !a.settled);
	try {
		const check = (t: S): string | null => {
			for (let o = 1; o <= ORIGINS.length; o++) {
				const n = of(t.asks, o);
				const mine = asks.filter((a) => a.origin === o);
				if (mine.length !== n)
					return `origin ${o} was asked ${mine.length} times in the code, ${n} in the design`;
				if (mine.some((a, i) => a.renew !== i > 0))
					return `origin ${o}'s asks carry renew=1 as [${mine.map((a) => a.renew).join(', ')}] in the code, only on the second in the design`;
			}
			if (asks.some((a) => a.origin === 0))
				return 'the code asked an origin that is not the peer’s';
			const long = asks.find((a) => a.timer?.ms !== TRY_MS);
			if (long !== undefined)
				return `an ask waits ${long.timer?.ms} ms in the code, ${TRY_MS} ms in the design`;
			const is_out = out() !== undefined;
			const want_out = t.try === 'out' || t.try === 'renew';
			if (is_out !== want_out)
				return `an ask is ${is_out ? '' : 'not '}out in the code, ${want_out ? '' : 'not '}in the design`;
			const is_reading = reading !== null && reading.res.bodyUsed && !reading.ended;
			if (is_reading !== (t.try === 'reading'))
				return `a body is ${is_reading ? '' : 'not '}being read in the code, ${t.try === 'reading' ? '' : 'not '}in the design`;
			const loose = bodies.filter((b) => b !== reading && !b.res.bodyUsed).length;
			if (loose !== t.loose)
				return `${loose} answers were neither read nor let go in the code, ${t.loose} in the design`;
			if (said.lines.length > 0) return `the code said ${said.lines[0]!.text}`;
			if (t.result === 'none') {
				if (result !== null) return 'the hole answered in the code, not in the design';
				return null;
			}
			if (result === null)
				return `the hole has not answered in the code, ${t.result} in the design`;
			if (t.result === 'thrown')
				return result.ok
					? `the hole answered ${result.status} in the code, it throws in the design`
					: null;
			if (!result.ok)
				return `the hole threw ${String(result.error)} in the code, ${t.result} in the design`;
			const want = t.result === 'html' ? 200 : t.result === 'keep' ? 204 : 502;
			if (result.status !== want)
				return `the hole answered ${result.status} in the code, ${want} in the design`;
			if (want === 200 && !result.html.includes(HTML))
				return `the hole's HTML is ${result.html} in the code, the region's in the design`;
			return null;
		};
		await settle();
		const start = check(walk_states[0]!);
		if (start !== null) return `as it starts: ${start}`;
		for (let i = 1; i < walk_states.length; i++) {
			const s = walk_states[i - 1]!;
			const t = walk_states[i]!;
			const at = `step ${i} (${describe_step(s as unknown as State, t as unknown as State)})`;
			const { kind, what } = step_of(s, t);
			switch (kind) {
				case 'ask': {
					set_federation(shell);
					set_current_request(() => request);
					const event = {
						url,
						request,
						cookies: { get: () => undefined },
						locals: {}
					} as unknown as RequestEvent;
					serve_federation(event).then(
						async (res) => {
							result = { ok: true, status: res!.status, html: await res!.text() };
						},
						(error: unknown) => void (result = { ok: false, error })
					);
					break;
				}
				case 'leave':
					visitor.abort(new Error('formal rig: the visitor left'));
					break;
				case 'body': {
					if (reading === null || reading.ended) return `${at}: no body is open in the code`;
					reading.ended = true;
					if (what === 'whole') {
						reading.control.enqueue(new TextEncoder().encode(HTML));
						reading.control.close();
					} else reading.control.error(new TypeError('terminated'));
					break;
				}
				default: {
					const a = out();
					if (a === undefined) return `${at}: no ask is out in the code`;
					if (what === 'none') {
						if (a.timer === undefined) return `${at}: the ask has no timer in the code`;
						timers.fire(a.timer);
					} else if (what === 's204') a.resolve(new Response(null, { status: 204 }));
					else if (what === 's200') {
						let control!: ReadableStreamDefaultController<Uint8Array>;
						const stream = new ReadableStream<Uint8Array>({ start: (c) => void (control = c) });
						const res = new Response(stream, { status: 200 });
						reading = { res, control, ended: false };
						a.resolve(res);
					} else if (what === 's403x') a.resolve(body_of(403, { 'x-ogygia-deny': 'expired' }));
					else if (what === 's302') a.resolve(body_of(302, { location: 'http://elsewhere.test/' }));
					else a.resolve(body_of(STATUS[what]!));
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
		said.uninstall();
		set_current_request(null);
		set_federation(null);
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
