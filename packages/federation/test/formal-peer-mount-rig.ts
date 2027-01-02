/**
 * THE PEER MOUNT RIG (internal/notes/FORMAL.md, "Rigs"): the real peer handle (`federate()`'s, with
 * its document cache), the real `mount()` routes over it (a plain one at `/cms/[...rest]`, a
 * streamed one at `/s/[...rest]`, served by a real `routes()` table), and the real thaw handle
 * (`serve_federation` on a signed `/og/thaw`), driven along every step of the design PeerMount
 * (internal/formal/designs/PeerMount.tla).
 *
 * The peer is one or two local servers, its origins. Each page call, and each POST, is held at the
 * origin it reached until the design's step answers it: an answer's headers first (200, its body
 * kept open), then a document of the version the step names (its page, its error page with status
 * 500, or a redirect) written to that body, a body cut partway (the socket destroyed), a 503, a
 * 500, or no answer: the socket is destroyed before headers, or the origin stays silent until the
 * hop's timeout fires. The hop's timer is the rig's own: each timer of the peer's `timeout` is
 * held, not started, and paired with the call it bounds (the rig's `fetch` names the call in a
 * header), and the design's step fires it, so no walk waits on the clock. Every hop response the
 * code was handed is kept, to compare whether its body is being read and how many answers were
 * neither read nor let go. A thaw notice it is sent back (the app passes each notice on to its peers) is
 * answered at once. Every answer closes its connection, so no call is sent on a socket kept from an
 * earlier one. A read is a request through the table, made inside the rig's own request context
 * (`set_current_request`), so the request's end cancels its read as the handle's does; a request
 * whose visitor leaves is aborted. Time is the fake `Date`, the store's clock: a copy's ttl runs out
 * when the rig moves it on by the ttl. The document cache is the app's vary store, one per process,
 * so each walk starts by evicting every document of the peer (`drop('all')`). A change of the peer is a new version of the page the servers answer with, and a
 * notice signed by the peer's key, delivered when the design takes it (a deploy's names every page,
 * a publish's the page's own path tag, another page's `p:/other`). The router's CSS registry
 * (`ogygia:server/router-css`, which a page render loads before its first byte) is the rig's own,
 * an app's with no page CSS, loaded before the first walk: no render waits on loading a module (a
 * module load is the test runner's I/O, so it takes the clock's time, and a step's settle counts
 * turns, not time).
 *
 * After each step the rig waits for the code to settle (each wait on a signal: a call arriving, a
 * connection closing, a response or a chunk of one, with a cap on the turns it waits), then
 * compares with the design's state: the calls the servers hold (none, or one at the design's
 * origin, the same call or a new one as the design's step says, and whether its body is being
 * read), how many answers were neither read nor let go (the design's `loose`), the copy the cache
 * keeps (read from the store's own memory backend, which the rig hands the peer handle wrapped only
 * to learn its keys: whether there is one, its version, whether it is a good page, and whether its
 * ttl ran out as the store reads it), each read (waiting, its streamed placeholder shown or nothing
 * yet; or answered with the status and the view the design's step shows, and the version its page
 * carries), the POST out and the origin it went to, and the warnings said (one
 * `federation_peer_unreachable` or `federation_peer_answer_invalid` per call that failed, and
 * nothing else).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { generateKeyPairSync } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RequestEvent } from '@sveltejs/kit';
import { vi } from 'vitest';
import type { memory_backend as MemoryBackend } from '@ogygia/core/internal/server';
import { routes } from '@ogygia/router';
import { componentCssHead } from '@ogygia/core/plugin/css';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { set_current_request } from '../../core/src/plugin/facts.ts';
import { federate } from '../src/federate.ts';
import { mount } from '../src/mount.ts';
import { serve_federation } from '../src/serve.ts';
import { set_federation } from '../src/registry.ts';
import fed_server from '../src/server.ts';
import { sign_headers, THAW_PATH } from '../src/wire.ts';
import type { Peer } from '../src/types.ts';

startPlugin(fed_server, { name: '@ogygia/federation' });
vi.useFakeTimers({ toFake: ['Date'] });

/** The peer documents' memory backend, as the peer handle opens it (the store's own, unchanged), and
 *  every key the store put in it. */
const docs = vi.hoisted(() => ({
	backend: null as { peek(key: string): unknown } | null,
	keys: new Set<string>()
}));
vi.mock('@ogygia/core/internal/server', async (original) => {
	const m = await original<typeof import('@ogygia/core/internal/server')>();
	const memory_backend: typeof MemoryBackend = (o) => {
		const b = m.memory_backend(o);
		const put = b.put.bind(b);
		docs.backend = b;
		b.put = (key, entry, p) => {
			docs.keys.add(key);
			return put(key, entry, p);
		};
		return b;
	};
	return { ...m, memory_backend };
});

vi.mock('ogygia:server/router-css', async () => {
	const { register_router_css_paths } = await import('@ogygia/core/internal/register');
	register_router_css_paths({});
	return {};
});
await componentCssHead([]);

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan, in_part } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'PeerMount';

/** A copy's ttl, in ms of the fake clock. (The memory backend's own timer lets a value go on the
 *  real clock past it: long enough that no walk outlasts it, and short of the 10 minutes a thaw
 *  notice's id is remembered for.) */
const TTL = 60_000;

/** The peer's hop timeout: a timer of this many ms is a hop's, held for the design to fire. */
const HOP_MS = 4321;

/** The header the rig's `fetch` names a hop's timer in. */
const TIMER_HEADER = 'x-rig-timer';

/** The hop timers made and not fired, by id; `unpaired`: the last one no call has taken yet. */
const hop_timers = new Map<number, () => void>();
let unpaired: number | null = null;
let next_timer = 0;

const real_set_timeout = globalThis.setTimeout;
globalThis.setTimeout = ((fn: () => void, ms?: number, ...args: unknown[]) => {
	if (ms !== HOP_MS) return real_set_timeout(fn, ms, ...args);
	const id = ++next_timer;
	hop_timers.set(id, fn);
	unpaired = id;
	return { unref() {}, ref() {}, hasRef: () => false, [Symbol.toPrimitive]: () => -id };
}) as typeof setTimeout;

const real_fetch = globalThis.fetch;
/** The hop responses the code was handed, by the hop timer that bounded the call. */
const answers: { timer: number; res: Response }[] = [];
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
	if (unpaired === null) return real_fetch(input, init);
	const timer = unpaired;
	const headers = new Headers(init?.headers);
	headers.set(TIMER_HEADER, String(timer));
	unpaired = null;
	const fetched = real_fetch(input, { ...init, headers });
	fetched.then(
		(res) => void answers.push({ timer, res }),
		() => {}
	);
	return fetched;
};

type Flight = { out: boolean; from: number; at: number; sent: string; reading: boolean };
type Entry = { has: boolean; ver: number; expired: boolean; got: string };
type Rd = { st: string; kind: string; shown: string };
type Note = { what: string; ver: number; st: string };
type View = { r: number; kind: string; got: string; status: number; shown: string; code: number };
type Last = { kind: string } & Record<string, unknown>;
type State = {
	pv: number;
	known: number;
	entry: Entry;
	flight: Flight;
	rd: Rd[];
	notes: Note[];
	others: number;
	loose: number;
	post: { out: boolean; n: number; at: number };
	last: Last;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Record<string, string> };

/** A call an origin heard: held until the rig answers it, or until its client lets it go. */
type Held = {
	id: number;
	origin: number;
	method: string;
	/** The id of the hop timer that bounds it, if the peer's hop made one. */
	timer: number | null;
	res: ServerResponse;
	req: IncomingMessage;
	/** Its headers were sent (a readable answer's body is now read). */
	headers: boolean;
	answered: boolean;
	closed: boolean;
};
const held: Held[] = [];
let next_call = 0;

function listen(origin: number): Promise<Server> {
	const server = createServer((req, res) => {
		if ((req.url ?? '').startsWith(THAW_PATH)) {
			req.resume();
			res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
			res.end('{"ok":true}');
			return;
		}
		const h: Held = {
			id: ++next_call,
			origin,
			method: req.method ?? 'GET',
			timer: Number(req.headers[TIMER_HEADER]) || null,
			req,
			res,
			headers: false,
			answered: false,
			closed: false
		};
		req.resume();
		res.on('close', () => {
			h.closed = true;
		});
		held.push(h);
	});
	return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}
const servers = [await listen(1), await listen(2)];
const origin_of = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;

/** The calls still out: neither answered nor let go. */
const open = (method = 'GET') =>
	held.filter((h) => !h.answered && !h.closed && h.method === method);

function send(h: Held, status: number, body: string): void {
	h.answered = true;
	h.headers = true;
	h.res.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
	h.res.end(body);
}

/** Sends call `h`'s readable headers, keeping its body open for the step that ends it. */
function send_headers(h: Held): string | null {
	if (h.headers) return `the call at origin ${h.origin} already sent its headers`;
	h.headers = true;
	h.res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
	h.res.write(' ');
	return null;
}

/** The page's document at version `v`, as the peer answers it for answer `o`. */
function doc_of(o: string, v: number): string {
	if (o === 'ok')
		return JSON.stringify({
			status: 200,
			title: 't',
			css: [],
			body: `<p data-v="${v}">v${v}</p>`,
			path: '/p',
			sources: []
		});
	if (o === 'errpage')
		return JSON.stringify({
			status: 500,
			title: 'e',
			css: [],
			body: `<p data-errpage data-v="${v}">e${v}</p>`,
			path: '/p',
			sources: []
		});
	return JSON.stringify({ status: 302, location: '/cms/elsewhere', title: '', css: [], body: '' });
}

/** Answers call `h` with `o` (a document of version `v`, or a failure); why it could not, or null. */
function answer(h: Held, o: string, v: number): string | null {
	if (o === 'silent') {
		h.answered = true;
		h.req.socket.destroy();
		return null;
	}
	if (o === 'hangs') {
		const fire = h.timer === null ? undefined : hop_timers.get(h.timer);
		if (fire === undefined) return `the call at origin ${h.origin} has no hop timer to fire`;
		h.answered = true;
		hop_timers.delete(h.timer!);
		fire();
		return null;
	}
	if (o === 'busy') send(h, 503, '');
	else if (o === 'broken') send(h, 500, '');
	else if (o === 'cut') {
		if (!h.headers) return `the call at origin ${h.origin} has no headers to cut`;
		h.answered = true;
		h.req.socket.destroy();
	} else {
		if (!h.headers) return `the call at origin ${h.origin} has no headers to end with its document`;
		h.answered = true;
		h.res.end(doc_of(o, v));
	}
	return null;
}

/** Lets the servers and the clock go. */
export function close(): void {
	for (const s of servers) {
		s.close();
		s.closeAllConnections();
	}
	set_current_request(null);
	set_federation(null);
	globalThis.setTimeout = real_set_timeout;
	globalThis.fetch = real_fetch;
	vi.useRealTimers();
}

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PEER_PUB = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const PEER_PRIV = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');

/** The request the running code belongs to: each read and post runs inside its own. */
const requests = new AsyncLocalStorage<Request>();
set_current_request(() => requests.getStore());

/** What the console said, since the step began. */
const said: string[] = [];
vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => void said.push(a.join(' ')));
vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void said.push(a.join(' ')));

/** A read: its request, and what came back of it. */
type Reader = {
	kind: string;
	ctl: AbortController;
	status: number;
	body: string;
	done: boolean;
	left: boolean;
	/** Settled by the rig's compare once its answer was compared. */
	compared: boolean;
};

/** One walk's world: its app, its readers, its POST, its notices' ids. */
interface World {
	base: number;
	app: ReturnType<typeof routes>;
	readers: Reader[];
	post: { done: boolean; status: number } | null;
	notices: string[];
	/** The call the design's flight is, once the code made one. */
	call: number | null;
	origins: number;
	version: number;
}

let walk_base = 1_800_000_000_000;
let walk_n = 0;

/** A fresh world: a new peer handle, on `origins` of the servers, and nothing of its kept. */
async function world(origins: number): Promise<World> {
	// (past every ttl the last walk ran its clock by)
	walk_base += 100 * TTL;
	walk_n++;
	vi.setSystemTime(walk_base);
	const { cms } = federate({
		name: 'shell',
		audience: '127.0.0.1',
		peers: {
			cms: {
				origin: servers.slice(0, origins).map(origin_of),
				key: PEER_PUB,
				timeout: HOP_MS,
				cache: { ttl: TTL }
			}
		}
	}) as { cms: Peer };
	await cms.drop('all');
	const app = routes({
		'/cms/[...rest]': mount(cms),
		'/s/[...rest]': mount(cms, { stream: true })
	});
	return {
		base: walk_base,
		app,
		readers: [],
		post: null,
		notices: [],
		call: null,
		origins,
		version: 0
	};
}

/** Reads `res`'s body into `rd` chunk by chunk, so a streamed placeholder shows as it comes. */
async function drain(rd: Reader, res: Response): Promise<void> {
	rd.status = res.status;
	const reader = res.body?.getReader();
	if (!reader) {
		rd.done = true;
		return;
	}
	const text = new TextDecoder();
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			rd.body += text.decode(value, { stream: true });
		}
	} catch {
		rd.left = true;
	}
	rd.done = true;
}

function start_read(w: World, kind: string): void {
	const ctl = new AbortController();
	const url = `http://127.0.0.1/${kind === 'load' ? 'cms' : 's'}/p`;
	const req = new Request(url, { signal: ctl.signal, headers: { accept: 'text/html' } });
	const rd: Reader = { kind, ctl, status: 0, body: '', done: false, left: false, compared: false };
	w.readers.push(rd);
	requests
		.run(req, () => w.app.fetch(req))
		.then(
			(res) => (res ? drain(rd, res) : ((rd.done = true), undefined)),
			() => {
				rd.left = true;
				rd.done = true;
			}
		);
}

function start_post(w: World): void {
	const url = 'http://127.0.0.1/cms/p';
	const req = new Request(url, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' },
		body: 'a=1'
	});
	const post = { done: false, status: 0 };
	w.post = post;
	requests
		.run(req, () => w.app.fetch(req))
		.then(
			async (res) => {
				post.status = res?.status ?? 0;
				await res?.text();
				post.done = true;
			},
			() => {
				post.done = true;
			}
		);
}

/** A notice as the peer posts it: signed with its key, for this app. */
function thaw_event(notice: { id: string; hop: number; tags: string[] | 'all' }): RequestEvent {
	const url = new URL(THAW_PATH, 'http://127.0.0.1');
	const bytes = new TextEncoder().encode(JSON.stringify(notice));
	const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
	const headers = {
		'content-type': 'application/json',
		...sign_headers(PEER_PRIV, 'POST', url, body as ArrayBuffer, undefined, '127.0.0.1')
	};
	return {
		url,
		request: new Request(url, { method: 'POST', headers, body }),
		cookies: { get: () => undefined },
		locals: {}
	} as unknown as RequestEvent;
}

async function notice(w: World, id: string, tags: string[] | 'all'): Promise<string | null> {
	const res = await serve_federation(thaw_event({ id, hop: 0, tags }));
	if (!res?.ok) return `the notice was refused (${res?.status ?? 'no answer'})`;
	return null;
}

const turn = () => new Promise<void>((done) => setImmediate(done));

/** Waits until `differs` says nothing (each turn a task), up to a cap of turns; then a few turns
 *  more, so a move the code makes just after is seen. What still differs, or null. */
async function settle(differs: () => string | null): Promise<string | null> {
	for (let i = 0; i < 20_000 && differs() !== null; i++) await turn();
	for (let i = 0; i < 40; i++) await turn();
	return differs();
}

const version_in = (html: string): number | null => {
	const m = /data-v="(\d+)"/.exec(html);
	return m ? Number(m[1]) : null;
};

/** What a read answered shows: as the design's views name them. */
function view_of(rd: Reader): { shown: string; code: number; ver: number | null } {
	const b = rd.body;
	if (rd.kind === 'stream') {
		const shown = b.includes('data-og-mount-moved')
			? 'movedcard'
			: b.includes('data-og-mount-failed')
				? 'card'
				: version_in(b) !== null
					? 'doc'
					: 'nothing';
		return { shown, code: rd.status, ver: version_in(b) };
	}
	const shown =
		rd.status >= 300 && rd.status < 400
			? 'redirect'
			: version_in(b) !== null
				? 'page'
				: rd.status >= 400
					? 'error'
					: 'nothing';
	return { shown, code: rd.status, ver: version_in(b) };
}

/** A document the store keeps: its leaf in the memory backend. */
type Leaf = {
	kind: string;
	expires: number;
	value: { doc: { status: number; body: string; location?: string } };
};

/** The copies the cache keeps (one page: at most one), as the design names one. */
function kept(): Entry[] {
	const out: Entry[] = [];
	for (const key of docs.keys) {
		const e = docs.backend?.peek(key) as Leaf | null | undefined;
		if (e == null || e.kind !== 'leaf') continue;
		const doc = e.value.doc;
		out.push({
			has: true,
			ver: version_in(doc.body) ?? 0,
			// (as the store reads it: an entry is served while now < expires)
			expired: Date.now() >= e.expires,
			got: doc.location ? 'moved' : doc.status >= 400 ? 'errpage' : 'ok'
		});
	}
	return out;
}

type Step =
	| { kind: 'read'; r: number; k: string }
	| { kind: 'headers' }
	| { kind: 'leave'; r: number }
	| { kind: 'ages' }
	| { kind: 'change'; n: number; c: string }
	| { kind: 'notice'; n: number; what: string }
	| { kind: 'copy'; n: number; what: string }
	| { kind: 'post' }
	| { kind: 'posted'; o: string }
	| { kind: 'lands'; o: string; v: number };

function step_of(s: State, t: State): Step {
	const l = t.last;
	switch (l.kind) {
		case 'read':
			return { kind: 'read', r: l.r as number, k: l.k as string };
		case 'headers':
			return { kind: 'headers' };
		case 'leave':
			return { kind: 'leave', r: l.r as number };
		case 'ages':
			return { kind: 'ages' };
		case 'change':
			return { kind: 'change', n: l.n as number, c: l.c as string };
		case 'notice':
			return { kind: 'notice', n: l.n as number, what: l.what as string };
		case 'copy':
			return { kind: 'copy', n: l.n as number, what: l.what as string };
		case 'post':
			return { kind: 'post' };
		case 'posted':
			return { kind: 'posted', o: l.o as string };
		case 'lands':
			return { kind: 'lands', o: l.o as string, v: l.v as number };
	}
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const describe_step = (step: Step): string => {
	switch (step.kind) {
		case 'read':
			return `read ${step.r} starts (${step.k === 'load' ? 'a plain mount' : 'a streamed mount'})`;
		case 'headers':
			return "the call's origin answers its headers, and its body starts to read";
		case 'leave':
			return `read ${step.r}'s request ends`;
		case 'ages':
			return "the copy's ttl runs out";
		case 'change':
			return `the peer changes (${step.c})`;
		case 'notice':
			return step.n === 0
				? 'a notice for another page is taken'
				: `notice ${step.n} (${step.what}) is taken`;
		case 'copy':
			return `a copy of notice ${step.n} (${step.what}) comes again`;
		case 'post':
			return 'a mounted form posts';
		case 'posted':
			return `the POST lands (${step.o})`;
		case 'lands':
			if (step.o === 'hangs') return "the call's origin stays silent past the timeout";
			return `the call's attempt lands: ${step.o}${step.o === 'ok' || step.o === 'errpage' ? ` of version ${step.v}` : ''}`;
	}
};

/** Whether the design's step makes a new call for the page (`same`: it goes on as the one out). */
function new_call(step: Step, t: State): boolean {
	if (!t.flight.out) return false;
	switch (step.kind) {
		case 'read':
			return t.last.started as boolean;
		case 'notice':
		case 'copy':
			return t.last.let_go as boolean;
		case 'post':
		case 'posted':
			return true;
		case 'lands':
			return !(t.last.ended as boolean);
		default:
			return false;
	}
}

/** Takes `step` on the code, from `s` to `t`. */
async function act(w: World, step: Step, _s: State, _t: State): Promise<string | null> {
	switch (step.kind) {
		case 'read':
			start_read(w, step.k);
			return null;
		case 'headers': {
			const calls = open();
			const h = calls.find((c) => c.id === w.call);
			if (!h) return 'no call out at the peer to answer with its headers';
			return send_headers(h);
		}
		case 'leave':
			w.readers[step.r - 1]!.ctl.abort();
			return null;
		case 'ages':
			vi.setSystemTime(Date.now() + TTL);
			return null;
		case 'change':
			w.notices[step.n - 1] = `n${walk_n}-${step.n}`;
			return null;
		case 'notice':
			if (step.n === 0) return notice(w, `o${walk_n}-${++w.version}`, ['p:/other']);
			return notice(w, w.notices[step.n - 1]!, step.what === 'deploy' ? 'all' : ['p:/p']);
		case 'copy':
			return notice(w, w.notices[step.n - 1]!, step.what === 'deploy' ? 'all' : ['p:/p']);
		case 'post':
			start_post(w);
			return null;
		case 'posted': {
			const h = open('POST')[0];
			if (!h) return 'no POST is out at the peer';
			if (step.o === 'applied')
				send(h, 200, JSON.stringify({ status: 303, location: '/cms/p', css: [], body: '' }));
			else send(h, 503, '');
			return null;
		}
		case 'lands': {
			const calls = open();
			const h = calls.find((c) => c.id === w.call);
			if (!h)
				return `no call out at the peer to land (${calls.length} out: ${calls.map((c) => `origin ${c.origin}`).join(', ')})`;
			return answer(h, step.o, step.v);
		}
	}
}

/** What differs between the code and the design's state `t`, after `step` from `s`. */
function differs(w: World, step: Step, s: State, t: State, fresh: boolean): string | null {
	const out: string[] = [];
	const calls = open();
	if (!t.flight.out) {
		if (calls.length > 0)
			out.push(
				`the code has ${calls.length} call(s) out (${calls.map((c) => `origin ${c.origin}`).join(', ')}), the design none`
			);
	} else if (calls.length !== 1) {
		out.push(`the code has ${calls.length} calls out, the design one at origin ${t.flight.at}`);
	} else {
		const c = calls[0]!;
		if (c.origin !== t.flight.at)
			out.push(`the code's call is at origin ${c.origin}, the design's at ${t.flight.at}`);
		if (fresh && c.id === w.call)
			out.push('the code went on with the call out, the design made a new one');
		if (!fresh && w.call !== null && c.id !== w.call)
			out.push('the code made a new call, the design went on with the one out');
	}
	const reading = calls.some(
		(c) => c.headers && answers.some((a) => a.timer === c.timer && a.res.bodyUsed)
	);
	if (reading !== t.flight.reading)
		out.push(
			`the call's body is ${reading ? '' : 'not '}being read, the design's ${t.flight.reading ? '' : 'not'}`
		);
	const loose = answers.filter((a) => !a.res.bodyUsed).length;
	if (loose !== t.loose)
		out.push(`the code left ${loose} answer(s) unread and not let go, the design ${t.loose}`);
	const posts = open('POST');
	if (posts.length !== (t.post.out ? 1 : 0))
		out.push(`the code has ${posts.length} POST(s) out, the design ${t.post.out ? 1 : 0}`);
	else if (t.post.out && posts[0]!.origin !== t.post.at)
		out.push(`the code's POST is at origin ${posts[0]!.origin}, the design's at ${t.post.at}`);
	if (s.post.out && !t.post.out && !(w.post?.done ?? false))
		out.push("the POST's request has not ended");
	const copies = kept();
	const e = t.entry;
	if (copies.length > 1) out.push(`the code keeps ${copies.length} copies of the page`);
	else if (copies.length !== (e.has ? 1 : 0))
		out.push(
			`the code ${copies.length > 0 ? 'keeps' : 'keeps no'} copy, the design ${e.has ? 'does' : 'none'}`
		);
	else if (e.has) {
		const k = copies[0]!;
		if (k.ver !== e.ver) out.push(`the copy kept is of version ${k.ver}, the design's of ${e.ver}`);
		if (k.got !== e.got) out.push(`the copy kept is ${k.got}, the design's ${e.got}`);
		if (k.expired !== e.expired)
			out.push(
				`the copy kept is ${k.expired ? '' : 'not '}past its ttl, the design's ${e.expired ? 'is' : 'is not'}`
			);
	}
	const views = new Map<number, View>(
		['read', 'lands'].includes(t.last.kind) ? (t.last.seen as View[]).map((v) => [v.r, v]) : []
	);
	for (let r = 1; r <= t.rd.length; r++) {
		const d = t.rd[r - 1]!;
		const c = w.readers[r - 1];
		if (d.st === 'idle') continue;
		if (!c) {
			out.push(`read ${r} never started`);
			continue;
		}
		if (d.st === 'waiting') {
			if (c.done) out.push(`read ${r} ended (${c.status}), the design's waits`);
			else if (c.kind === 'stream') {
				const placeholder = c.body.includes('data-og-mount-fallback');
				if (placeholder !== (d.shown === 'fallback'))
					out.push(
						`read ${r} shows ${placeholder ? 'its placeholder' : 'nothing yet'}, the design's ${d.shown}`
					);
			}
			continue;
		}
		const v = views.get(r);
		if (v === undefined) continue;
		if (!c.done) {
			out.push(`read ${r} has not ended, the design answered it (${v.shown})`);
			continue;
		}
		const got = view_of(c);
		if (got.shown !== v.shown) out.push(`read ${r} shows ${got.shown}, the design's ${v.shown}`);
		if (got.code !== v.code) out.push(`read ${r} answered ${got.code}, the design's ${v.code}`);
		const ver = t.last.kind === 'read' ? (t.last.ver as number) : (t.last.v as number);
		if (['page', 'doc'].includes(v.shown) && got.ver !== ver)
			out.push(`read ${r} shows version ${got.ver}, the design's ${ver}`);
	}
	const fails = said.filter((x) => /federation_peer_(unreachable|answer_invalid)/.test(x)).length;
	const failed = typeof t.last.said === 'number' ? t.last.said : 0;
	if (fails !== failed) out.push(`the code said ${fails} failure(s), the design ${failed}`);
	const other = said.filter((x) => !/federation_peer_(unreachable|answer_invalid)/.test(x));
	if (other.length > 0) out.push(`the code said: ${other.join('; ')}`);
	return out.length === 0 ? null : out.join('; ');
}

/** Takes `step` and compares; what differs, or null. */
async function take(w: World, step: Step, s: State, t: State): Promise<string | null> {
	said.length = 0;
	const fresh = new_call(step, t);
	const refused = await act(w, step, s, t);
	if (refused !== null) return refused;
	const d = await settle(() => differs(w, step, s, t, fresh));
	if (d !== null) return d;
	w.call = t.flight.out ? (open()[0]?.id ?? null) : null;
	return null;
}

/** Walks `path` of `plan` in a fresh world; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const w = await world(Number(plan.sizes.Origins));
	try {
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			const step = step_of(s, t);
			const d = await take(w, step, s, t);
			if (d !== null) return `step ${i} (${describe_step(step)}): ${d}`;
		}
		return null;
	} finally {
		for (const rd of w.readers) rd.ctl.abort();
		for (const h of open('GET').concat(open('POST'))) h.req.socket.destroy();
		await settle(() => (open().length + open('POST').length > 0 ? 'calls out' : null));
		held.length = 0;
		answers.length = 0;
		hop_timers.clear();
		unpaired = null;
	}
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
