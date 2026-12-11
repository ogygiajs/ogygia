/**
 * THE SIGNED HOP RIG (internal/notes/FORMAL.md, "Rigs"): the real `sign_headers`,
 * `verify_signed_request` and its replay memory, and `peer_fetch`, driven along every step of the
 * design SignedHop (internal/formal/designs/SignedHop.tla).
 *
 * The receiver's clock is the fake `Date`, one millisecond a tick, and its window (`skewMs`) is the
 * design's `Skew` ticks. A sign is `sign_headers` with the clock set to the call's signing time: a
 * listed key for `cms.test` (the receiver's audience), a key the receiver does not list, or the
 * listed key for `dash.test`. A delivery is `verify_signed_request` on a request carrying the call's
 * headers, all of them, only the token, or only the older headers, with the first signature it
 * carries changed or not. After it the rig compares whether the code accepted it, and whether it
 * said `federation_replay_full`, with the design's `last`. A hop is `peer_fetch` to a real local
 * server that answers the design's document or a redirect to a second local server; the rig
 * compares whether it threw `Redirected`, and whether the second server ever heard a signed request,
 * with the design's.
 *
 * The replay memory is the real `nonces()`, one per walk, held to the rig's `Max` (the code's holds
 * 100,000): `@ogygia/machine`'s `nonces` is replaced by one that hands each take to the walk's own.
 * Before each walk one good call is taken, so the full memory's warning starts each walk unsaid, as
 * the design's `told` does.
 */
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { vi } from 'vitest';
import type { Nonces } from '@ogygia/machine';

const memory = vi.hoisted(() => ({ current: null as Nonces | null }));

vi.mock('@ogygia/machine', async (actual) => {
	const m = await actual<typeof import('@ogygia/machine')>();
	return {
		...m,
		nonces: (): Nonces => ({
			take: (key, until, now) => memory.current!.take(key, until, now),
			get size() {
				return memory.current!.size;
			}
		})
	};
});

const { nonces } = await vi.importActual<typeof import('@ogygia/machine')>('@ogygia/machine');
const { startPlugin } = await import('@ogygia/core/plugin/testing');
const { default: fed_server } = await import('../src/server.ts');
const { sign_headers, verify_signed_request } = await import('../src/wire.ts');
const { peer_fetch, Redirected } = await import('../src/hop.ts');

startPlugin(fed_server, { name: '@ogygia/federation' });
vi.useFakeTimers({ toFake: ['Date'] });

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'SignedHop';

const sizes = rig_of(NAME).rig.sizes;
const MAX = Number(sizes.Max);
const SKEW = Number(sizes.Skew);
if (Object.values(rig_of(NAME).rig.bug_sizes ?? {}).some((s) => 'Max' in s || 'Skew' in s))
	throw new Error('formal rig SignedHop: the memory and the window are held at the rig’s sizes');

type Last =
	| { kind: 'none' | 'tick' | 'sign' }
	| { kind: 'send'; c: number; f: string; t: string; verdict: string; said: boolean }
	| { kind: 'hop'; answer: string; failed: boolean };
type State = {
	now: number;
	calls: { ts: number; by: string }[];
	reached: string[];
	last: Last;
};
export type Plan = { states: State[]; walks: number[][] };

function pair(): { pub: string; priv: string } {
	const { publicKey, privateKey } = generateKeyPairSync('ed25519');
	return {
		pub: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
		priv: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
	};
}
const LISTED = pair();
const UNLISTED = pair();
const AT_CMS = { publicKeys: [LISTED.pub], audience: 'cms.test', skewMs: SKEW };
const SIGNER: Record<string, { priv: string; aud: string }> = {
	good: { priv: LISTED.priv, aud: 'cms.test' },
	unlisted: { priv: UNLISTED.priv, aud: 'cms.test' },
	other: { priv: LISTED.priv, aud: 'dash.test' }
};

/** The two local servers a hop reaches: the peer, which answers as the design says, and elsewhere,
 *  where its redirect points, which notes every signed request it hears. Every answer closes its
 *  connection, so no request is sent on a socket kept from an earlier one (one that is fails the
 *  walk): a walk can hold the event loop for longer than a server keeps an idle socket, and a socket
 *  the server drops just as the next request is written on it fails that request with
 *  `ECONNRESET`. */
const net = { answer: 'doc', heard_elsewhere: false, reused: 0 };
const sockets = new WeakSet<Socket>();
function listen(
	handle: (req: { headers: Record<string, unknown> }) => [number, string, Record<string, string>]
): Promise<Server> {
	const server = createServer((req, res) => {
		if (sockets.has(req.socket)) net.reused++;
		sockets.add(req.socket);
		const [status, body, headers] = handle(req);
		res.writeHead(status, { 'content-type': 'application/json', connection: 'close', ...headers });
		res.end(body);
	});
	return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}
const origin = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
const elsewhere = await listen((req) => {
	if (typeof req.headers['x-og-cap'] === 'string') net.heard_elsewhere = true;
	return [200, '{}', {}];
});
const peer = await listen(() =>
	net.answer === 'doc' ? [200, '{}', {}] : [302, '', { location: `${origin(elsewhere)}/x` }]
);

/** Lets the servers and the clock go. */
export function close(): void {
	for (const s of [peer, elsewhere]) {
		s.close();
		s.closeAllConnections();
	}
	vi.useRealTimers();
}

/** One walk's world: its base time, its calls' headers, and what the code was seen to do. */
interface World {
	base: number;
	headers: Record<string, string>[];
}

let walk_base = 1_800_000_000_000;

/** A fresh world: a replay memory of its own, and the warning's streak ended by a good call. */
function world(): World {
	walk_base += 1000;
	memory.current = nonces({ max: MAX });
	vi.setSystemTime(walk_base - 100);
	const url = new URL('http://cms.test/og/fragment/page?path=/primer');
	const primer = sign_headers(LISTED.priv, 'GET', url, undefined, undefined, 'cms.test');
	if (verify_signed_request(AT_CMS, new Request(url, { headers: primer }), url) === null)
		throw new Error('formal rig SignedHop: the primer call was refused');
	memory.current = nonces({ max: MAX });
	net.heard_elsewhere = false;
	vi.setSystemTime(walk_base);
	return { base: walk_base, headers: [] };
}

const url_of = (c: number) => new URL(`http://cms.test/og/fragment/page?path=/p${c}`);

/** `sig` with its first character changed, kept in its alphabet. */
const flip = (sig: string) => (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);

type Step =
	| { kind: 'tick' }
	| { kind: 'sign'; by: string; ts: number }
	| { kind: 'send'; c: number; f: string; t: string }
	| { kind: 'hop'; answer: string };

function step_of(s: State, t: State): Step {
	const l = t.last;
	if (l.kind === 'tick' && t.now > s.now) return { kind: 'tick' };
	if (l.kind === 'sign' && t.calls.length > s.calls.length) {
		const k = t.calls[t.calls.length - 1]!;
		return { kind: 'sign', by: k.by, ts: k.ts };
	}
	if (l.kind === 'send') return { kind: 'send', c: l.c, f: l.f, t: l.t };
	if (l.kind === 'hop') return { kind: 'hop', answer: l.answer };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const describe_step = (step: Step): string =>
	step.kind === 'tick'
		? 'time passes a tick'
		: step.kind === 'sign'
			? `${step.by} signs a call at ${step.ts}`
			: step.kind === 'send'
				? `call ${step.c} is delivered with ${step.f}${step.t === 'sig' ? ', its signature changed' : ''}`
				: `a signed request to the peer is answered with a ${step.answer}`;

/** Takes `step` on the code, from `s` to `t`; what differs from the design after it, or null. */
async function take(w: World, step: Step, s: State, t: State): Promise<string | null> {
	if (step.kind === 'tick') {
		vi.setSystemTime(w.base + t.now);
		return null;
	}
	if (step.kind === 'sign') {
		const signer = SIGNER[step.by]!;
		vi.setSystemTime(w.base + step.ts);
		const c = w.headers.length + 1;
		w.headers.push(
			sign_headers(signer.priv, 'GET', url_of(c), undefined, { sub: 'u1' }, signer.aud)
		);
		vi.setSystemTime(w.base + s.now);
		return null;
	}
	if (step.kind === 'send') {
		const headers = { ...w.headers[step.c - 1]! };
		if (step.f === 'cap') for (const h of ['x-og-ts', 'x-og-n', 'x-og-sig']) delete headers[h];
		if (step.f === 'older') delete headers['x-og-cap'];
		if (step.t === 'sig') {
			if (step.f === 'older') headers['x-og-sig'] = flip(headers['x-og-sig']!);
			else {
				const parts = headers['x-og-cap']!.split('.');
				parts[3] = flip(parts[3]!);
				headers['x-og-cap'] = parts.join('.');
			}
		}
		const warned: string[] = [];
		const spy = vi
			.spyOn(console, 'warn')
			.mockImplementation((...a: unknown[]) => void warned.push(a.join(' ')));
		let accepted: boolean;
		try {
			const url = url_of(step.c);
			accepted = verify_signed_request(AT_CMS, new Request(url, { headers }), url) !== null;
		} finally {
			spy.mockRestore();
		}
		const said = warned.filter((x) => x.includes('federation_replay_full')).length;
		const other = warned.filter((x) => !x.includes('federation_replay_full'));
		const l = t.last as Extract<Last, { kind: 'send' }>;
		const out: string[] = [];
		if (accepted !== (l.verdict === 'ok'))
			out.push(
				`the code ${accepted ? 'accepted' : 'refused'} it, the design ${l.verdict === 'ok' ? 'accepted' : `refused it (${l.verdict})`}`
			);
		if (said !== (l.said ? 1 : 0))
			out.push(`the code said federation_replay_full ${said} times, the design ${l.said ? 1 : 0}`);
		if (other.length > 0) out.push(`the code warned ${other.join('; ')}`);
		return out.length === 0 ? null : out.join('; ');
	}
	net.answer = step.answer;
	let failed: boolean;
	try {
		const res = await peer_fetch(new URL(`${origin(peer)}/og/fragment/page?path=/`), {
			key: LISTED.priv,
			claims: { sub: 'u1' },
			timeout: 5000
		});
		await res.text();
		failed = false;
	} catch (e) {
		if (!(e instanceof Redirected)) throw e;
		failed = true;
	}
	if (net.reused > 0)
		throw new Error(
			'formal rig SignedHop: a request was sent on a socket kept from an earlier one'
		);
	const l = t.last as Extract<Last, { kind: 'hop' }>;
	const out: string[] = [];
	if (failed !== l.failed)
		out.push(
			`the request ${failed ? 'failed' : 'was read'}, the design's ${l.failed ? 'failed' : 'was read'}`
		);
	const far = t.reached.includes('elsewhere');
	if (net.heard_elsewhere !== far)
		out.push(
			`elsewhere ${net.heard_elsewhere ? 'heard' : 'never heard'} a signed request, in the design it ${far ? 'did' : 'did not'}`
		);
	return out.length === 0 ? null : out.join('; ');
}

/** Walks `path` of `plan` in a fresh world; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const w = world();
	for (let i = 1; i < path.length; i++) {
		const s = plan.states[path[i - 1]!]!;
		const t = plan.states[path[i]!]!;
		const step = step_of(s, t);
		const d = await take(w, step, s, t);
		if (d !== null) return `step ${i} (${describe_step(step)}): ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const started = performance.now();
	const out: string[] = [];
	for (const path of plan.walks) {
		const d = await walk(plan, path);
		if (d === null) continue;
		const steps = path
			.slice(1)
			.map(
				(s, i) => `  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[s]!))}`
			);
		out.push(`${d}\n${steps.join('\n')}`);
		if (stop_at_first) break;
	}
	const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
	const s = ((performance.now() - started) / 1000).toFixed(1);
	process.stdout.write(`formal rig ${NAME}: ${plan.walks.length} walks, ${steps} steps, ${s} s\n`);
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { today, planted, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};
