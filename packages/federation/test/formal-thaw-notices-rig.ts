/**
 * THE THAW NOTICES RIG (internal/notes/FORMAL.md, "Rigs"): the real `broadcast_thaw` over the
 * real outbox of publish notices (`post_thaw`, `peer_fetch`, the federation's peer policy), driven
 * along every step of the design ThawNotices (internal/formal/designs/ThawNotices.tla).
 *
 * The producer is a real federation, `cms`, with two peers, `p1` and `p2`. Each try is a `fetch`
 * the rig holds until the design's step answers it. Peer `p1` is a real receiver: a second real
 * federation, `p1`, whose thaw handle (`serve_federation` on the signed POST the producer sent)
 * answers the try, its store being the rig's `invalidate` hook, which applies the notice or throws
 * as the design's step says. Peer `p2` is the rig's own receiver, which keeps the ids it applied.
 * A try the peer takes is the receiver's answer; one it refuses, its 503; one it never answers,
 * the try's 5 s timer fired; one whose answer is lost, the receiver's answer dropped and the
 * `fetch` rejected. What `p1` passes on to its own peers is answered at once and is not the
 * design's. The realm's timers are the rig's (`Timers`), and so is its clock, which keeps each
 * peer's own time (a step of one peer's send runs on that peer's time, as its send runs on its own:
 * the policy's deadline counts from the send's start). A try never answered moves the peer's time
 * on by the try's 5 s before its timer fires, and a wait ends at the time it is due, so the
 * policy's 30 s deadline is met as the code would meet it. A wait between tries must be one timer
 * of the policy's wait after that try (no jitter: the rig's random is 0).
 *
 * After each step the code's microtasks run out, and the rig compares each peer's tries sent and
 * whether one is out, each notice's id, what each receiver applied, how many times
 * `federation_thaw_notice_failed` named each peer (and `plugin_hook_failed` once for each notice
 * `p1`'s store refused), the timers pending (each send's deadline while
 * it is out, and its wait), and what the broadcast answered (the peers it names), with the design.
 * Any other message is a difference.
 */
import { generateKeyPairSync } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { clock } from '@ogygia/machine';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { register_hooks } from '../../core/src/plugin/hooks.ts';
import { broadcast_thaw, federate } from '../src/federate.ts';
import { current_federation, set_federation } from '../src/registry.ts';
import { serve_federation } from '../src/serve.ts';
import fed_server from '../src/server.ts';
import type { Federation } from '../src/types.ts';
import {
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

export const NAME = 'ThawNotices';

/** The code that says a peer was given up. */
const GAVE_UP = 'federation_thaw_notice_failed';
/** How long a try waits for its answer (the docs: "each try waiting up to 5 seconds"). */
const TRY_MS = 5000;
/** The code core says a store's hook failed with: once for each notice `p1`'s store refused. */
const STORE_FAILED = 'plugin_hook_failed';

type S = {
	published: boolean;
	send: Record<string, string>;
	tries: Record<string, number>;
	how: Record<string, string>;
	applied: Record<string, number>;
	kept: Record<string, boolean>;
	said: Record<string, number>;
	answered: boolean;
	named: string[];
};

const key_pair = () => {
	const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-65');
	return {
		pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
		priv: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
	};
};
const CMS = key_pair();

federate({
	name: 'cms',
	key: CMS.priv,
	peers: { p1: { origin: 'http://p1.test' }, p2: { origin: 'http://p2.test' } }
});
const producer: Federation = current_federation()!;
federate({
	name: 'p1',
	audience: 'p1.test',
	peers: { cms: { origin: 'http://cms.test', key: CMS.pub } }
});
const receiver: Federation = current_federation()!;
set_federation(null);

type Kind = 'publish' | 'took' | 'refused' | 'silent' | 'lost' | 'wait' | 'answers';

/** The step from `s` to `t`, and the peer it is of. */
function step_of(s: S, t: S): { kind: Kind; p: string } {
	if (!s.published && t.published) return { kind: 'publish', p: '' };
	for (const p of Object.keys(t.send)) {
		if (s.send[p] === 'waiting' && t.send[p] === 'out') return { kind: 'wait', p };
		if (s.send[p] === 'out' && t.send[p] !== 'out') return { kind: t.how[p] as Kind, p };
	}
	return { kind: 'answers', p: '' };
}

export const describe_step = (a: State, b: State): string => {
	const s = a as unknown as S;
	const t = b as unknown as S;
	const { kind, p } = step_of(s, t);
	switch (kind) {
		case 'publish':
			return 'the app publishes';
		case 'took':
			return `${p} takes try ${s.tries[p]}`;
		case 'refused':
			return `${p} refuses try ${s.tries[p]} (its store failed)`;
		case 'silent':
			return `${p} never answers try ${s.tries[p]}`;
		case 'lost':
			return `${p} applies try ${s.tries[p]}, and its answer is lost`;
		case 'wait':
			return `${p}'s wait ends, and try ${t.tries[p]} goes out`;
		default:
			return 'the broadcast answers';
	}
};

/** A try the producer sent, held until the rig answers it. */
type Try = {
	peer: string;
	id: string;
	body: ArrayBuffer;
	headers: Headers;
	timer: Timer;
	resolve: (r: Response) => void;
	reject: (e: unknown) => void;
	settled: boolean;
};

/** Walks `path` of `plan`; what differed, or null. */
async function walk(states: S[], path: number[]): Promise<string | null> {
	const walk_states = path.map((i) => states[i]!);
	let now = 0;
	const peer_now: Record<string, number> = { p1: 0, p2: 0 };
	const clocks = clock as { mono: () => number };
	const mono = clocks.mono;
	clocks.mono = () => now;
	const float = Math.random;
	Math.random = () => 0;
	const timers = new Timers(() => now);
	const real_fetch = globalThis.fetch;
	const warn = console.warn;
	const error = console.error;
	const said: { text: string; args: unknown[] }[] = [];
	console.warn = (...a: unknown[]) => void said.push({ text: a.map(String).join(' '), args: a });
	console.error = console.warn;
	const tries: Try[] = [];
	const try_timers = new Set<Timer>();
	const waits = new Map<string, Timer>();
	const id = crypto.randomUUID();
	const applied: Record<string, number> = { p1: 0, p2: 0 };
	const kept = new Set<string>();
	let store: 'applies' | 'fails' = 'applies';
	let refused = 0;
	const leave = register_hooks({
		invalidate(tags: string[]) {
			if (tags.join() !== 'a:cms') return;
			if (store === 'fails') throw new Error('formal rig: the store is down');
			applied.p1!++;
		}
	});
	timers.install();
	globalThis.fetch = ((input: URL, init: RequestInit) => {
		const host = new URL(String(input)).hostname.split('.')[0]!;
		const timer = timers.pending().at(-1)!;
		try_timers.add(timer);
		if (host === 'cms') return Promise.resolve(Response.json({ ok: true }));
		return new Promise<Response>((resolve, reject) => {
			const body = init.body as ArrayBuffer;
			const t: Try = {
				peer: host,
				id: (JSON.parse(new TextDecoder().decode(body)) as { id: string }).id,
				body,
				headers: new Headers(init.headers),
				timer,
				resolve: (r) => {
					t.settled = true;
					resolve(r);
				},
				reject: (e) => {
					t.settled = true;
					reject(e);
				},
				settled: false
			};
			init.signal?.addEventListener('abort', () => t.reject(init.signal!.reason));
			tries.push(t);
		});
	}) as typeof fetch;
	/** The answer of `p`'s receiver to try `t`, applying it as the design's step says. */
	const receive = async (t: Try, p: string, fails: boolean): Promise<Response> => {
		if (p === 'p1') {
			store = fails ? 'fails' : 'applies';
			if (fails) refused++;
			const url = new URL('/og/thaw', 'http://p1.test');
			set_federation(receiver);
			try {
				const event = {
					url,
					request: new Request(url, { method: 'POST', headers: t.headers, body: t.body }),
					cookies: { get: () => undefined },
					locals: {}
				} as unknown as RequestEvent;
				return (await serve_federation(event))!;
			} finally {
				set_federation(null);
			}
		}
		if (kept.has(t.id)) return Response.json({ ok: true, deduped: true });
		if (fails) return Response.json({ ok: false }, { status: 503 });
		applied.p2!++;
		kept.add(t.id);
		return Response.json({ ok: true, thawed: 0 });
	};
	let answer: string[] | null = null;
	try {
		const check = (t: S): string | null => {
			for (const p of Object.keys(t.send)) {
				const mine = tries.filter((x) => x.peer === p);
				if (mine.length !== t.tries[p])
					return `${mine.length} tries went to ${p} in the code, ${t.tries[p]} in the design`;
				const out = mine.some((x) => !x.settled);
				if (out !== (t.send[p] === 'out'))
					return `a try to ${p} is ${out ? '' : 'not '}out in the code, ${t.send[p] === 'out' ? '' : 'not '}in the design`;
				if (applied[p] !== t.applied[p])
					return `${p} applied the notice ${applied[p]} times in the code, ${t.applied[p]} in the design`;
				const told = said.filter((l) => l.text.includes(GAVE_UP) && l.args.includes(p)).length;
				if (told !== t.said[p])
					return `${GAVE_UP} named ${p} ${told} times in the code, ${t.said[p]} in the design`;
			}
			const failed = said.filter((l) => l.text.includes(STORE_FAILED)).length;
			if (failed !== refused)
				return `${STORE_FAILED} was said ${failed} times in the code, ${refused} as p1's store refused`;
			const other = said.find((l) => !l.text.includes(GAVE_UP) && !l.text.includes(STORE_FAILED));
			if (other !== undefined) return `the code said ${other.text}`;
			if (tries.some((x) => x.id !== id)) return 'a try carried another id than the notice’s';
			const long = tries.find((x) => x.timer.ms !== TRY_MS);
			if (long !== undefined)
				return `a try to ${long.peer} waits ${long.timer.ms} ms for its answer in the code, ${TRY_MS} ms in the docs`;
			const pending = timers.pending().filter((x) => !try_timers.has(x)).length;
			const want = Object.values(t.send).reduce(
				(n, v) => n + (v === 'out' ? 1 : v === 'waiting' ? 2 : 0),
				0
			);
			if (pending !== want)
				return `${pending} timers are pending in the code, ${want} in the design (each send's deadline, and its wait)`;
			const ended = Object.values(t.send).every((v) => v === 'took' || v === 'missed');
			if (t.answered || !ended) {
				const named = t.answered ? [...t.named].sort().join(', ') : null;
				const got = answer === null ? null : answer.join(', ');
				if (got !== named)
					return `the broadcast answered ${got === null ? 'nothing' : `[${got}]`} in the code, ${named === null ? 'nothing' : `[${named}]`} in the design`;
			}
			return null;
		};
		await settle();
		const start = check(walk_states[0]!);
		if (start !== null) return `as it starts: ${start}`;
		for (let i = 1; i < walk_states.length; i++) {
			const s = walk_states[i - 1]!;
			const t = walk_states[i]!;
			const at = `step ${i} (${describe_step(s as unknown as State, t as unknown as State)})`;
			const { kind, p } = step_of(s, t);
			now = p === '' ? 0 : peer_now[p]!;
			const before = new Set(timers.pending());
			const last = tries.filter((x) => x.peer === p && !x.settled).at(-1);
			if (['took', 'refused', 'silent', 'lost'].includes(kind) && last === undefined)
				return `${at}: no try to ${p} is out in the code`;
			switch (kind) {
				case 'publish':
					// oxlint-disable-next-line ogygia/no-silent-failures -- the broadcast never rejects; a rejection shows as no answer, compared after each step
					void broadcast_thaw(producer, { id, hop: 0, tags: 'all' }).then((missed) => {
						answer = [...missed].sort();
					});
					break;
				case 'took':
					last!.resolve(await receive(last!, p, false));
					break;
				case 'refused':
					last!.resolve(await receive(last!, p, true));
					break;
				case 'silent':
					now += TRY_MS;
					timers.fire(last!.timer);
					break;
				case 'lost':
					await receive(last!, p, false);
					last!.reject(new TypeError('fetch failed'));
					break;
				case 'wait': {
					const w = waits.get(p);
					if (w === undefined) return `${at}: the code set no wait for ${p}`;
					now = w.due;
					timers.fire(w);
					waits.delete(p);
					break;
				}
				default:
			}
			await settle();
			if (p !== '') peer_now[p] = now;
			if (t.send[p] === 'waiting' && s.send[p] === 'out') {
				const set = timers.pending().filter((x) => !before.has(x) && !try_timers.has(x));
				const ms = [200, 1000, 5000][Math.min(s.tries[p]!, 3) - 1]!;
				if (set.length !== 1 || set[0]!.ms !== ms)
					return `${at}: the code set waits of [${set.map((x) => x.ms).join(', ')}] ms, the design one of ${ms} ms`;
				waits.set(p, set[0]!);
			}
			const d = check(t);
			if (d !== null) return `${at}: ${d}`;
		}
		return null;
	} catch (e) {
		return `a step threw: ${e instanceof Error ? e.stack : String(e)}`;
	} finally {
		leave();
		globalThis.fetch = real_fetch;
		timers.uninstall();
		console.warn = warn;
		console.error = error;
		clocks.mono = mono;
		Math.random = float;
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
