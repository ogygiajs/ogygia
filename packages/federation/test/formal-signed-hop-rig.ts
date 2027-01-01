/**
 * THE SIGNED HOP RIG (internal/notes/FORMAL.md, "Rigs"): the real `sign_headers`,
 * `verify_signed_request` and its replay memory, and `peer_fetch`, driven along every step of the
 * design SignedHop (internal/formal/designs/SignedHop.tla).
 *
 * The receiver's clock is the fake `Date`, one millisecond a tick, and its window (`skewMs`) is the
 * design's `Skew` ticks. A sign is `sign_headers` with the clock set to the call's signing time, by
 * the listed key for `cms.test` (the receiver's audience). A delivery is `verify_signed_request` on
 * a request carrying the call's headers, all of them, only the token, or only the older headers: as
 * signed, with the first signature it carries changed, or with a signed field changed and every
 * signature kept, once for each field (the claims in `x-og-user`, the path, the method), so a field
 * left out of either form's signed data is accepted where the design refuses. A foreign delivery is
 * a call signed on the spot by a key the receiver does not list, or by the listed key for
 * `dash.test`. After each the rig compares whether the code accepted it, and whether it said
 * `federation_replay_full`, with the design's `last`. A hop is `peer_fetch` to a real local server
 * that answers the design's document, or each redirect in turn (301, 302, 303, 307 and 308 to a
 * second local server, and a 302 with no `location`); the rig compares whether each threw
 * `Redirected`, and whether the second server heard a signed request, with the design's. Its
 * claims are `hop_claims` (carry.ts, as a peer handle builds them) for a shell request of the
 * design's visitor, on which the shell read the design's `before` first; the rig compares the
 * varies they carry and their values with the design's `claims`, and the shell's read set once
 * they are built with its `after`. The varies are a stand-in owner's (`t:`): its value is the
 * visitor's, and every carrier but `t:local`'s crosses a hop.
 *
 * The replay memory is the real `nonces()`, one per walk, held to the `Max` its plan was drawn at
 * (the code's holds 100,000): `@ogygia/machine`'s `nonces` is replaced by one that hands each take
 * to the walk's own. Before each walk one good call is taken, so the full memory's warning starts
 * each walk unsaid, as the design's `told` does. Each call the code takes into it is kept until the
 * tick the design's new entry ends, so a memory end taken from the wrong clock differs on the
 * delivery that takes it.
 */
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { vi } from 'vitest';
import type { Nonces } from '@ogygia/machine';
import type { Claims } from '../src/wire.ts';

const memory = vi.hoisted(() => ({
	current: null as Nonces | null,
	taken: [] as number[]
}));

vi.mock('@ogygia/machine', async (actual) => {
	const m = await actual<typeof import('@ogygia/machine')>();
	return {
		...m,
		nonces: (): Nonces => ({
			take: (key, until, now) => {
				const took = memory.current!.take(key, until, now);
				if (took === 'taken') memory.taken.push(until);
				return took;
			},
			get size() {
				return memory.current!.size;
			}
		})
	};
});

const { nonces } = await vi.importActual<typeof import('@ogygia/machine')>('@ogygia/machine');
const { startPlugin } = await import('@ogygia/core/plugin/testing');
const { handle } = await import('@ogygia/core/server');
const { ownerHandle } = await import('@ogygia/core/plugin');
const { default: fed_server } = await import('../src/server.ts');
const { sign_headers, verify_signed_request } = await import('../src/wire.ts');
const { peer_fetch, Redirected } = await import('../src/hop.ts');
const { carried_of, hop_claims } = await import('../src/carry.ts');

const { app } = startPlugin(fed_server, { name: '@ogygia/federation' });

/** The design's vary `d`, by the stand-in owner's name for it. */
const vary_of = (d: string) => `t:${d}`;
/** The varies the peer declares: one a hop carries, and one whose carrier does not cross a hop. */
const DECLARED = ['hop', 'local'].map(vary_of);
/** The value the owner recomputes for each vary of a visitor (the design's `Value`). */
const VALUE: Record<string, string> = { va: 'control', vb: 'treat' };
handle({
	vary: {
		owners: [
			ownerHandle({
				prefix: 't:',
				recompute: (request) => VALUE[request.headers.get('who') ?? ''],
				carrier: (name) => (name === vary_of('local') ? {} : { hop: true })
			})
		]
	}
});
vi.useFakeTimers({ toFake: ['Date'] });

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'SignedHop';

const SKEW = Number(rig_of(NAME).rig.sizes.Skew);
if (Object.values(rig_of(NAME).rig.bug_sizes ?? {}).some((s) => 'Skew' in s))
	throw new Error('formal rig SignedHop: the window is held at the rig’s sizes');

type Last =
	| { kind: 'none' | 'tick' | 'sign' }
	| { kind: 'send'; c: number; f: string; t: string; verdict: string; said: boolean }
	| { kind: 'foreign'; by: string; f: string; verdict: string }
	| {
			kind: 'hop';
			answer: string;
			failed: boolean;
			elsewhere: boolean;
			who: string;
			claims: [string, string][];
			before: string[];
			after: string[];
	  };
type Entry = { c: number; rec: string; until: number };
type State = {
	now: number;
	calls: { ts: number }[];
	mem: Entry[];
	last: Last;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Record<string, string> };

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
const FOREIGN: Record<string, { priv: string; aud: string }> = {
	unlisted: { priv: UNLISTED.priv, aud: 'cms.test' },
	other: { priv: LISTED.priv, aud: 'dash.test' }
};

/** A redirect the peer answers: its status, and whether it carries a `location`. */
type Redirect = { status: number; location: boolean };
const REDIRECTS: readonly Redirect[] = [
	{ status: 301, location: true },
	{ status: 302, location: true },
	{ status: 303, location: true },
	{ status: 307, location: true },
	{ status: 308, location: true },
	{ status: 302, location: false }
];

/** The two local servers a hop reaches: the peer, which answers its document or `redirect`, and
 *  elsewhere, where a redirect points, which notes every signed request it hears. Every answer
 *  closes its connection, so no request is sent on a socket kept from an earlier one (one that is
 *  fails the walk): a walk can hold the event loop for longer than a server keeps an idle socket,
 *  and a socket the server drops just as the next request is written on it fails that request with
 *  `ECONNRESET`. */
const net = { redirect: null as Redirect | null, heard_elsewhere: false, reused: 0 };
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
const peer = await listen(() => {
	const r = net.redirect;
	if (r === null) return [200, '{}', {}];
	const headers: Record<string, string> = r.location ? { location: `${origin(elsewhere)}/x` } : {};
	return [r.status, '', headers];
});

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

/** A fresh world: a replay memory of its own holding `max`, and the warning's streak ended by a
 *  good call. */
function world(max: number): World {
	walk_base += 1000;
	memory.current = nonces({ max });
	vi.setSystemTime(walk_base - 100);
	const url = new URL('http://cms.test/og/fragment/page?path=/primer');
	const primer = sign_headers(LISTED.priv, 'GET', url, undefined, undefined, 'cms.test');
	if (verify_signed_request(AT_CMS, new Request(url, { headers: primer }), url) === null)
		throw new Error('formal rig SignedHop: the primer call was refused');
	memory.current = nonces({ max });
	net.heard_elsewhere = false;
	vi.setSystemTime(walk_base);
	return { base: walk_base, headers: [] };
}

const url_of = (c: number, path = `/p${c}`) =>
	new URL(`http://cms.test/og/fragment/page?path=${path}`);

/** `sig` with its first character changed, kept in its alphabet. */
const flip = (sig: string) => (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);

type Step =
	| { kind: 'tick' }
	| { kind: 'sign'; ts: number }
	| { kind: 'send'; c: number; f: string; t: string }
	| { kind: 'foreign'; by: string; f: string }
	| { kind: 'hop'; answer: string; who: string; before: string[] };

function step_of(s: State, t: State): Step {
	const l = t.last;
	if (l.kind === 'tick' && t.now > s.now) return { kind: 'tick' };
	if (l.kind === 'sign' && t.calls.length > s.calls.length)
		return { kind: 'sign', ts: t.calls[t.calls.length - 1]!.ts };
	if (l.kind === 'send') return { kind: 'send', c: l.c, f: l.f, t: l.t };
	if (l.kind === 'foreign') return { kind: 'foreign', by: l.by, f: l.f };
	if (l.kind === 'hop') return { kind: 'hop', answer: l.answer, who: l.who, before: l.before };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const describe_step = (step: Step): string =>
	step.kind === 'tick'
		? 'time passes a tick'
		: step.kind === 'sign'
			? `a call is signed at ${step.ts}`
			: step.kind === 'send'
				? `call ${step.c} is delivered with ${step.f}${step.t === 'sig' ? ', its signature changed' : step.t === 'field' ? ', a signed field changed' : ''}`
				: step.kind === 'foreign'
					? `a call signed by the ${step.by} key is delivered with ${step.f}`
					: `visitor ${step.who}'s shell, having read ${step.before.join(', ') || 'nothing'}, sends a signed request to the peer, answered with a ${step.answer}`;

/** `headers` in form `f`: all of them, only the token, or only the older headers. */
function in_form(headers: Record<string, string>, f: string): Record<string, string> {
	const out = { ...headers };
	if (f === 'cap') for (const h of ['x-og-ts', 'x-og-n', 'x-og-sig']) delete out[h];
	if (f === 'older') delete out['x-og-cap'];
	return out;
}

/** A delivery as the receiver gets it: its request and the URL it is checked against. */
type Delivery = { request: Request; url: URL };

/** Call `c`'s deliveries for tamper `t`: one, as signed or with its first signature changed, or
 *  one for each signed field changed (the claims, the path, the method) with the signature kept. */
function deliveries(c: number, headers: Record<string, string>, f: string, t: string): Delivery[] {
	const url = url_of(c);
	if (t === 'none') return [{ request: new Request(url, { headers }), url }];
	if (t === 'sig') {
		const h = { ...headers };
		if (f === 'older') h['x-og-sig'] = flip(h['x-og-sig']!);
		else {
			const parts = h['x-og-cap']!.split('.');
			parts[3] = flip(parts[3]!);
			h['x-og-cap'] = parts.join('.');
		}
		return [{ request: new Request(url, { headers: h }), url }];
	}
	const moved = url_of(c, '/elsewhere');
	const other = new URL(url);
	other.pathname = '/og/fragment/other';
	const claims = Buffer.from(JSON.stringify({ sub: 'u2' })).toString('base64');
	return [
		{ request: new Request(url, { headers: { ...headers, 'x-og-user': claims } }), url },
		{ request: new Request(moved, { headers }), url: moved },
		{ request: new Request(other, { headers }), url: other },
		{ request: new Request(url, { method: 'POST', headers }), url }
	];
}

/** Checks each of `ds` with `console.warn` heard: whether any was accepted, and what was warned. */
function check(ds: Delivery[]): { accepted: boolean; warned: string[] } {
	const warned: string[] = [];
	const spy = vi
		.spyOn(console, 'warn')
		.mockImplementation((...a: unknown[]) => void warned.push(a.join(' ')));
	let accepted = false;
	try {
		for (const d of ds)
			if (verify_signed_request(AT_CMS, d.request, d.url) !== null) accepted = true;
	} finally {
		spy.mockRestore();
	}
	return { accepted, warned };
}

/** What differs between a check and the design's verdict and its `said`. */
function verdict_differs(
	got: { accepted: boolean; warned: string[] },
	verdict: string,
	said_full: boolean
): string | null {
	const said = got.warned.filter((x) => x.includes('federation_replay_full')).length;
	const other = got.warned.filter((x) => !x.includes('federation_replay_full'));
	const out: string[] = [];
	if (got.accepted !== (verdict === 'ok'))
		out.push(
			`the code ${got.accepted ? 'accepted' : 'refused'} it, the design ${verdict === 'ok' ? 'accepted' : `refused it (${verdict})`}`
		);
	if (said !== (said_full ? 1 : 0))
		out.push(`the code said federation_replay_full ${said} times, the design ${said_full ? 1 : 0}`);
	if (other.length > 0) out.push(`the code warned ${other.join('; ')}`);
	return out.length === 0 ? null : out.join('; ');
}

/** The claims a hop of visitor `who` signs, built on a shell request that read `before` first;
 *  what differs from the design's `claims` and `after`, or null. */
async function claims_differ(
	who: string,
	before: readonly string[],
	l: Extract<Last, { kind: 'hop' }>
): Promise<{ claims: Claims | undefined; differs: string | null }> {
	const request = new Request('http://shell.test/x', { headers: { who } });
	for (const d of before) app.vary(request, vary_of(d), VALUE[who]!);
	const claims = await hop_claims(app, request, DECLARED);
	const out: string[] = [];
	const got = Object.entries(carried_of(claims)).map(([n, v]) => `${n}=${v}`);
	const want = l.claims.map(([d, v]) => `${vary_of(d)}=${v}`);
	if (JSON.stringify(got.sort()) !== JSON.stringify(want.sort()))
		out.push(
			`the claims carried ${got.join(', ') || 'no vary'}, the design's ${want.join(', ') || 'no vary'}`
		);
	const read = [...app.reads(request).varies.keys()];
	const after = l.after.map(vary_of);
	if (JSON.stringify(read.sort()) !== JSON.stringify(after.sort()))
		out.push(
			`once the claims were built the shell had read ${read.join(', ') || 'nothing'}, the design's ${after.join(', ') || 'nothing'}`
		);
	return { claims, differs: out.length === 0 ? null : out.join('; ') };
}

/** `peer_fetch` to the peer answering `redirect` (or its document), signing `claims`: whether it
 *  threw `Redirected`. */
async function hop(redirect: Redirect | null, claims: Claims | undefined): Promise<boolean> {
	net.redirect = redirect;
	let failed: boolean;
	try {
		const res = await peer_fetch(new URL(`${origin(peer)}/og/fragment/page?path=/`), {
			key: LISTED.priv,
			claims,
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
	return failed;
}

/** Takes `step` on the code, from `s` to `t`; what differs from the design after it, or null. */
async function take(w: World, step: Step, s: State, t: State): Promise<string | null> {
	if (step.kind === 'tick') {
		vi.setSystemTime(w.base + t.now);
		return null;
	}
	if (step.kind === 'sign') {
		vi.setSystemTime(w.base + step.ts);
		const c = w.headers.length + 1;
		w.headers.push(
			sign_headers(LISTED.priv, 'GET', url_of(c), undefined, { sub: 'u1' }, 'cms.test')
		);
		vi.setSystemTime(w.base + s.now);
		return null;
	}
	if (step.kind === 'send') {
		const headers = in_form(w.headers[step.c - 1]!, step.f);
		const l = t.last as Extract<Last, { kind: 'send' }>;
		memory.taken = [];
		const d = verdict_differs(
			check(deliveries(step.c, headers, step.f, step.t)),
			l.verdict,
			l.said
		);
		const kept = (e: Entry) =>
			s.mem.some((o) => o.c === e.c && o.rec === e.rec && o.until === e.until);
		const ends = t.mem.filter((e) => !kept(e)).map((e) => e.until);
		const took = memory.taken.map((u) => u - w.base);
		if (
			d === null &&
			JSON.stringify(took.sort((a, b) => a - b)) !== JSON.stringify(ends.sort((a, b) => a - b))
		)
			return `the code kept it until ${took.join(', ') || 'never'}, the design until ${ends.join(', ') || 'never'}`;
		return d;
	}
	if (step.kind === 'foreign') {
		const signer = FOREIGN[step.by]!;
		const url = url_of(0, '/foreign');
		const headers = sign_headers(signer.priv, 'GET', url, undefined, { sub: 'u1' }, signer.aud);
		const l = t.last as Extract<Last, { kind: 'foreign' }>;
		memory.taken = [];
		const d = verdict_differs(
			check([{ request: new Request(url, { headers: in_form(headers, step.f) }), url }]),
			l.verdict,
			false
		);
		if (d === null && l.verdict !== 'ok' && memory.taken.length > 0)
			return `the code kept a call it refused, until ${memory.taken.join(', ')}; the design keeps none`;
		return d;
	}
	const l = t.last as Extract<Last, { kind: 'hop' }>;
	const out: string[] = [];
	const { claims, differs } = await claims_differ(step.who, step.before, l);
	if (differs !== null) out.push(differs);
	for (const r of step.answer === 'doc' ? [null] : REDIRECTS) {
		const what =
			r === null ? 'its document' : `a ${r.status}${r.location ? '' : ' with no location'}`;
		const failed = await hop(r, claims);
		if (failed !== l.failed)
			out.push(
				`answered ${what}, the request ${failed ? 'failed' : 'was read'}, the design's ${l.failed ? 'failed' : 'was read'}`
			);
		if (net.heard_elsewhere !== l.elsewhere)
			out.push(
				`answered ${what}, elsewhere ${net.heard_elsewhere ? 'heard' : 'never heard'} a signed request, in the design it ${l.elsewhere ? 'did' : 'did not'}`
			);
		net.heard_elsewhere = false;
	}
	return out.length === 0 ? null : out.join('; ');
}

/** Walks `path` of `plan` in a fresh world; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const w = world(Number(plan.sizes.Max));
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
