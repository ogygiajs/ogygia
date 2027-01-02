/**
 * The federation request server — SERVER ONLY (imports the region secret virtuals). The handle
 * delegates every `/og/fragment/*`, `/og/thaw`, and `/og/frag` (deferred hole) request here. Reads
 * the app's registration from `current_federation()`; unregistered apps serve nothing (null).
 *
 * This is the v2 replacement for the v1 `expose()` / `catalog()` / `proxy()` route files: the
 * handle owns all of it, so a `federate()` in hooks.server.ts is the whole wiring.
 */
import { version } from '$app/env';
import { backoffAfter, clock, flights, policy, random, say, type Policy } from '@ogygia/machine';
import type { RequestEvent } from '@sveltejs/kit';
import type { ServerApp } from '@ogygia/core/plugin';
import {
	EMPTY_REGION_STYLE_TAG,
	note_fragment,
	OG_MOVED,
	seal_inline_styles
} from '@ogygia/core/internal/server';
import { current_federation } from './registry.ts';
import { broadcast_thaw, deploy_thaws, SourceCapture } from './federate.ts';
import { set_hole_signer } from './hole.ts';
import { fed_app } from './app.ts';
import { reads_of } from './carry.ts';
import { warn } from './messages.ts';
import {
	verify_signed_request,
	absolutize,
	lift_document,
	moved_card,
	json_response,
	json_error,
	read_capped_body,
	child_traceparent,
	USER_HEADER_NAME,
	FRAGMENT_ROUTES_PATH,
	FRAGMENT_BASE,
	OFF_SITE_PATH_RE,
	THAW_PATH,
	type Claims,
	type VerifyConfig
} from './wire.ts';
import type { Federation, Peer, Widget } from './types.ts';
import { hop_failure_status } from './peer.ts';

const HOLE_PATH = '/og/frag';

/** Every configured peer's public keys — the authorized-caller set for an inbound request. */
function inbound_verify(fed: Federation): VerifyConfig {
	const publicKeys: string[] = [];
	for (const peer of fed.peers.values()) publicKeys.push(...peer.keys);
	return { publicKeys, audience: fed.audience, skewMs: fed.skew_ms };
}

/** The HMAC-signed message for a deferred hole capability (peer + kind + target + search + exp).
 *  Version 2: the fields as one JSON array, so no two holes share a message (version 1 joined them
 *  with dots): test/federation.test.ts › "a hole signature covers each field on its own". */
const hole_message = (peer: string, kind: string, target: string, search: string, exp: string) =>
	`frag/2:${JSON.stringify([peer, kind, target, search, exp])}`;

/**
 * Install the hole signer: a deferred hole is one of the app's own capabilities (`app.capability`),
 * so it lives as long as a local hole would on the same page (for the life of the deploy on a page
 * postrender stores or a shared cache keeps), and once expired the runtime renews it the same way.
 * Idempotent.
 */
export function install_federation(app: ServerApp): void {
	set_hole_signer(({ peer, kind, target, search }) => {
		const { exp, sig, k } = app.capability.mint((e) => hole_message(peer, kind, target, search, e));
		// `exp`, `sig` and `k` (the key it names, #1007) last: the volatile tail a region's identity
		// cuts off
		const q = new URLSearchParams({ peer, kind, target, search, exp, sig, k });
		return `${HOLE_PATH}?${q}`;
	});
}

// Deploy-thaw: on the first federation request after a boot with a NEW build id, a producer app
// broadcasts a thaw-all so every consumer drops the stored pages that baked its now-stale assets.
// A store plugin keeps the last build it saw (the shared `lastBuild` hook; on a shared store only a
// changed `version` fires). No store plugin: nothing remembers a build, nothing fires.
//
// Its lifecycle, one machine: not checked yet (or a check to try again, with the time a request may,
// and the thaw OWED, if one was found due: its notice and the peers that have not taken it),
// checking (requests meanwhile join it), done. The store answers once, at the first check: the
// instance that sees the new build first moves the marker, and it alone owes the thaw from then on,
// so the other instances of the app never thaw the peers again. An owed thaw goes again, under the
// same id, only to the peers that missed it, for DEPLOY_THAW_ROUNDS checks; then a warning names
// who never took it (their stored pages keep the old build until their TTL). It once flipped to done
// before the work and was never tried again: one store blip at the first request after a deploy, and
// consumers kept pages with stale asset hashes until TTL (#198).
/** A thaw found due: its notice id, the peers that have not taken it, and the rounds sent so far. */
type Owed = { id: string; peers: ReadonlySet<string>; rounds: number };

const deploy_thaw = $machine<{
	unchecked: { after: number; owed: Owed | null };
	checking: { run: Promise<void> };
	done: {};
}>()({
	name: 'deploy thaw',
	initial: 'unchecked',
	steps: { unchecked: ['checking'], checking: ['done', 'unchecked'], done: [] }
});

/** How the deploy check and its owed thaw are tried again: by a request at least 30 s after the last
 *  (no timer: a request does it, so an idle instance holds none), the owed thaw sent to the peers
 *  that missed it for 10 rounds before it is given up (#221). Five minutes rides out a peer's own
 *  deploy; past it the peer is down for real, and the warning names it. */
const DEPLOY_THAW_POLICY: Policy = policy({
	attempts: 10,
	backoff: [30_000],
	jitter: 0,
	deadline: Infinity
});
/** A check to try again is tried by a request at least this long after the last. */
const DEPLOY_RETRY_MS = backoffAfter(DEPLOY_THAW_POLICY, 1);
/** How many rounds an owed thaw is sent to the peers that missed it before it is given up. */
export const DEPLOY_THAW_ROUNDS: number = DEPLOY_THAW_POLICY.attempts;

let deploy = $machine.$run(deploy_thaw, { after: 0, owed: null });

/** Tests: forget the deploy thaw's state (a fresh boot). */
export function reset_deploy_thaw_for_tests(): void {
	deploy = $machine.$run(deploy_thaw, { after: 0, owed: null });
}

/** The deploy check for this request: start it, join the one running, or nothing (done, or one to
 *  try again that is not due yet). */
export function deploy_thaw_check(fed: Federation): Promise<void> {
	if (fed.deploy !== 'auto') return Promise.resolve();
	const s = deploy.now;
	if (s.kind === 'checking') return s.run;
	if (s.kind === 'done' || clock.mono() < s.after) return Promise.resolve();
	const run = check_deploy(fed, s.owed).then(checked);
	deploy.$move('unchecked', 'checking', { run });
	return run;
}

/** What a check leaves: done, or a check to try again (with the thaw still owed, if one is). */
type Checked = { done: true } | { done: false; owed: Owed | null };

/** A check ended: done, or tried again by a request after DEPLOY_RETRY_MS. */
function checked(c: Checked): void {
	if (c.done) deploy.$move('checking', 'done');
	else
		deploy.$move('checking', 'unchecked', { after: clock.mono() + DEPLOY_RETRY_MS, owed: c.owed });
}

/** One check (it never throws). `owed`: the thaw an earlier check found due, still owed. */
async function check_deploy(fed: Federation, owed: Owed | null): Promise<Checked> {
	if (!fed.expose && fed.widgets.size === 0) return { done: true }; // only producers matter
	const app = fed_app();
	if (!app) return { done: true };
	try {
		if (!owed) {
			// (throws when the store cannot answer: a check to try again, not "no store")
			const seen = await app.ask.lastBuild(version);
			if (seen === undefined || seen === version) return { done: true };
			owed = { id: random.uuid(), peers: new Set(fed.peers.keys()), rounds: 0 };
		}
		const missed = await broadcast_thaw(
			fed,
			{ id: owed.id, hop: 0, tags: 'all' },
			owed.peers,
			deploy_thaws
		);
		if (missed.size === 0) return { done: true };
		const rounds = owed.rounds + 1;
		if (rounds < DEPLOY_THAW_ROUNDS)
			return { done: false, owed: { id: owed.id, peers: missed, rounds } };
		warn('federation_deploy_thaw_undelivered', { peers: [...missed].join(', '), rounds });
		return { done: true };
	} catch {
		return { done: false, owed };
	}
}

/** A path the dispatch below would serve: a deferred hole, a thaw, a table page or a widget. */
const is_federation_path = (path: string): boolean =>
	path.endsWith(HOLE_PATH) || path.endsWith(THAW_PATH) || path.includes(FRAGMENT_BASE);

/** Says once that a federation path came in before any `federate()` ran, until one does (#1501). */
const unregistered = say({ max: 1 });

/** Dispatch a federation request, or null if the path is none of ours. */
export async function serve_federation(event: RequestEvent): Promise<Response | null> {
	const fed = current_federation();
	const { url } = event;
	const path = url.pathname;
	if (!fed) {
		// (it falls through, as it always has, but no longer as a bare 404 nobody explains)
		if (is_federation_path(path))
			unregistered.once('unregistered', () => warn('federation_unregistered', { path }));
		return null;
	}
	unregistered.ok('unregistered');

	if (path.endsWith(FRAGMENT_ROUTES_PATH)) {
		// oxlint-disable-next-line ogygia/no-silent-failures -- a check never rejects (a failed one is tried again later)
		void deploy_thaw_check(fed);
		return serve_expose(fed, event);
	}
	if (path.endsWith(HOLE_PATH)) return serve_hole(fed, event);
	if (path.endsWith(THAW_PATH)) return serve_thaw(fed, event);
	// widgets: /og/fragment/<name> (but NOT /og/fragment/page, handled above)
	const frag_at = path.indexOf(FRAGMENT_BASE);
	if (frag_at !== -1) {
		const name = path.slice(frag_at + FRAGMENT_BASE.length);
		if (name && !name.includes('/')) {
			// oxlint-disable-next-line ogygia/no-silent-failures -- a check never rejects (a failed one is tried again later)
			void deploy_thaw_check(fed);
			return serve_widget(fed, event, name);
		}
	}
	return null;
}

/**
 * The URL an exposed table is asked at: always on the app's own origin. Path and search are set
 * apart, so neither can re-home it; a path that would (`//host`, `/\host`) is refused (null).
 * Test: serve-expose.test.ts.
 */
function expose_target(origin: string, base: string, path: string, search: string): URL | null {
	if (OFF_SITE_PATH_RE.test(path)) return null;
	const target = new URL(origin);
	target.pathname = base + (path.startsWith('/') ? path : `/${path}`);
	target.search = search;
	return target.origin === origin ? target : null;
}

const is_redirect_status = (status: number): boolean => status >= 300 && status < 400;

// ── expose: the whole route table as a fragment document ─────────────────────────────────────
async function serve_expose(fed: Federation, event: RequestEvent): Promise<Response | null> {
	if (!fed.expose) return json_error(404, 'this app exposes no route table (federate({ expose }))');
	const { url, request } = event;
	const t0 = clock.mono();
	const trace = child_traceparent(request.headers.get('traceparent'));
	const path = url.searchParams.get('path') ?? '/';
	const search = url.searchParams.get('search') ?? '';
	const target = expose_target(url.origin, fed.base, path, search);
	if (!target) return json_error(400, 'path must start with exactly one "/"');

	const body = await read_capped_body(request, fed.max_body);
	if (body === 'too large') return json_error(413, 'body too large');
	if (body === 'unreadable') return json_error(400, 'the body did not arrive whole');

	// signature gate FIRST (401 before any routing) unless intentionally open
	let claims: Claims | undefined;
	if (!fed.open) {
		const v = verify_signed_request(inbound_verify(fed), request, url, body);
		if (!v) return json_error(401, 'invalid or missing signature');
		claims = v.user;
	}

	const fwd = new Request(target, { method: request.method, headers: request.headers, body });
	fwd.headers.delete(USER_HEADER_NAME); // the raw header never counts as identity
	fwd.headers.set('traceparent', trace.traceparent);
	const app = fed_app();
	app?.linkRequest(fwd, request, 'forward', claims ?? {});
	// @why a fragment lands in a host page whose style policy may have gone out already, so its region sheets are linked, never inlined (test: packages/federation/test/serve-expose.test.ts › the table renders a fragment on a request that inlines no region sheet (#2738))
	seal_inline_styles(fwd);
	note_fragment(request, fed.base + path);

	const capture = new SourceCapture(request);
	const sources = capture.sources;
	let res: Response | null;
	let html = '';
	try {
		res = await fed.expose.fetch(fwd, event);
		// @why a streamed page reads its sources and varies while its body is read (test: test/stored-page-thaw.test.ts › names that peer’s tags and reads in its own fragment (streamed))
		if (res && !is_redirect_status(res.status)) html = await res.text();
	} finally {
		capture.end();
	}

	const reads = app ? reads_of(app, fwd, request) : {};
	for (const [name, value] of Object.entries(reads))
		if (value === null) app?.vary(request, name);
		else app?.vary(request, name, value);
	const doc = (d: Record<string, unknown>) => {
		const ms = Math.round((clock.mono() - t0) * 10) / 10;
		return json_response(
			{
				...d,
				reads,
				sources: [...sources],
				build: version,
				trace: { trace_id: trace.trace_id, span_id: trace.span_id },
				server_ms: ms
			},
			200,
			{ 'server-timing': `og-fragment;dur=${ms}` }
		);
	};

	if (!res) return doc({ status: 404, title: 'not found', css: [], body: 'router did not match' });
	if (is_redirect_status(res.status))
		return doc({
			status: res.status,
			location: res.headers.get('location') ?? '/',
			title: '',
			css: [],
			body: ''
		});
	return doc({ status: res.status, path: fed.base + path, ...lift_document(html, url.origin) });
}

// ── widgets: /og/fragment/<name> ─────────────────────────────────────────────────────────────
async function serve_widget(fed: Federation, event: RequestEvent, name: string): Promise<Response> {
	const { url, request } = event;
	// the manifest is deliberately UNSIGNED — inventory, not data (CI diffs it)
	if (name === '__catalog') {
		const names = [...fed.widgets.keys()].sort();
		const widgets = Object.fromEntries(
			names.map((n) => [n, { props: [...(fed.widgets.get(n)!.props ?? [])].sort() }])
		);
		return json_response({ names, widgets, vary: [...fed.vary].sort() });
	}
	let user: Claims | undefined;
	if (!fed.open) {
		const v = verify_signed_request(inbound_verify(fed), request, url);
		if (!v) return json_error(401, 'invalid or missing signature');
		user = v.user;
	}
	const def = fed.widgets.get(name);
	if (!def) return json_error(404, `unknown fragment '${name}'`);
	const trace = child_traceparent(request.headers.get('traceparent'));
	const t0 = clock.mono();
	const props: Record<string, string> = {};
	for (const [k, v] of url.searchParams) props[k] = v;

	const capture = new SourceCapture(request);
	const sources = capture.sources;
	let baked: Awaited<ReturnType<Widget>>;
	try {
		baked = await def.make(props, { user, request, url });
	} finally {
		capture.end();
	}
	if (baked?.html == null) return json_error(500, 'fragment did not bake');
	const ms = Math.round((clock.mono() - t0) * 10) / 10;
	return json_response(
		{
			html: with_empty_region_style(absolutize(baked.html, url.origin)),
			origin: url.origin,
			sources: [...sources],
			build: version,
			trace: { trace_id: trace.trace_id, span_id: trace.span_id },
			server_ms: ms
		},
		200,
		{ 'server-timing': `og-fragment;dur=${ms}` }
	);
}

/** A widget's HTML, with the empty-region style before it when it holds a region: a host page
 *  without ogygia's head still gives its empty regions a box. */
export function with_empty_region_style(html: string): string {
	return html.includes('<ogygia-region') ? EMPTY_REGION_STYLE_TAG + html : html;
}

// ── deferred holes: /og/frag (the shell's own signed capability) ──────────────────────────────
async function serve_hole(fed: Federation, event: RequestEvent): Promise<Response> {
	const { url } = event;
	const p = url.searchParams;
	const peer_name = p.get('peer') ?? '';
	const kind = p.get('kind') ?? '';
	const target = p.get('target') ?? '';
	const search = p.get('search') ?? '';
	// expired, renewal, bad signature: answered as a region hole is (a 403 the runtime renews once)
	const opened = fed_app()?.capability.open(event, (e) =>
		hole_message(peer_name, kind, target, search, e)
	);
	if (!opened) return new Response('forbidden', { status: 403 });
	if (!opened.ok) return opened.response;
	const peer = fed.peers.get(peer_name);
	if (!peer) return new Response('unknown peer', { status: 404 });
	const traceparent = child_traceparent(event.request.headers.get('traceparent')).traceparent;
	// one of the peer's own region endpoints, its fragment carried: no hop, no claims (the peer
	// signed what it renders into its own capability). Not the region's answer: a 502, the
	// fallback stands and the runtime says so.
	if (kind === 'endpoint') {
		const got = await peer.endpoint(target, traceparent);
		if (got === null) return new Response('bad gateway', { status: 502, headers: NO_STORE });
		if (got.status === 204)
			return new Response(null, { status: 204, headers: { ...NO_STORE, ...opened.headers } });
		return hole_html(got.html, opened.headers);
	}

	// (a renewal's answer carries the fresh capability, which the runtime adopts for later fetches)
	const answer = (html: string, status = 200) => hole_html(html, opened.headers, status);
	try {
		if (kind === 'widget') {
			const props: Record<string, string> = {};
			for (const [k, v] of new URLSearchParams(search)) props[k] = v;
			const wdoc = await peer.widgetDoc(event.request, target, props, traceparent);
			return answer(wdoc.html);
		}
		const doc = await peer.doc(event.request, target, search, traceparent);
		if (doc.location) return answer(String(moved_card(OG_MOVED, 'section', doc.location)));
		if (doc.status >= 400) return answer('', doc.status);
		return answer((doc.css?.join('') ?? '') + (doc.head ?? '') + doc.body);
	} catch (e) {
		// a failed hop is an error status, never an empty success: the region keeps its fallback and
		// the runtime asks again (test/hole-peer-failure.test.ts, #937). A bad answer was said by the
		// peer's reader.
		return answer('', hop_failure_status(e));
	}
}

/** A hole response: the runtime swaps this HTML into the region element and its islands wake (an
 *  error status: it keeps the fallback and tries again). */
function hole_html(html: string, headers: Record<string, string>, status = 200): Response {
	return new Response(html, {
		status,
		headers: { 'content-type': 'text/html; charset=utf-8', ...NO_STORE, ...headers }
	});
}

/** A hole's answer is per visitor and per capability: never kept by a cache. */
const NO_STORE = { 'cache-control': 'no-store' };

// ── thaw: /og/thaw (a peer's publish/deploy notice) ──────────────────────────────────────────
const NOTICE_TTL_MS = 10 * 60_000;

/** A notice as this app applies it: who sent it, and what it thaws here. */
type Received = {
	fed: Federation;
	id: string;
	hop: number;
	tags: string[] | 'all';
	sender: Peer;
	sender_name: string;
};

/**
 * The receiver's half of the sender's outbox: the notices applied, by id. A notice is applied
 * first and its id kept after (#287), as a flight is kept only once it lands: a failed apply keeps
 * nothing, so the sender's retry of it is applied. A copy that arrives while it applies joins it,
 * and one after is dropped. Ids are kept 10 minutes, the newest 10 000 at most.
 */
const SAME_NOTICE = 'an id names one notice: a copy of it is that notice again';
const applied_notices = flights.keyed<Received>()({
	name: 'federation thaws applied',
	key: ['id'],
	ignore: {
		fed: SAME_NOTICE,
		hop: SAME_NOTICE,
		tags: SAME_NOTICE,
		sender: SAME_NOTICE,
		sender_name: SAME_NOTICE
	},
	run: apply_thaw,
	keep: NOTICE_TTL_MS,
	max: 10_000
});

/** Applies a notice here, then passes it on to this app's own consumers: the number of tags it
 *  thawed. Throws when the store did not apply it (nothing is passed on then). */
async function apply_thaw(n: Received): Promise<number> {
	// map the sender's tags into THIS app's namespace (how its peer handle filed the pages)
	const local = map_thaw_tags(n.sender_name, n.tags);
	// the cached documents from that peer go either way (they are this app's own memory); the
	// stored pages go through the store, which can fail (the store said why: plugin_hook_failed)
	if (local.length) await n.sender.drop(new Set(local));
	else if (n.tags === 'all') await n.sender.drop('all');
	if (local.length) await fed_app()?.notify.invalidate(local);
	else if (n.tags === 'all') await fed_app()?.notify.invalidate([`a:${n.sender_name}`]);
	// chain: tell MY consumers, with the tags I just applied, hop+1 (an outbox send, kept alive past
	// this answer; a consumer that never took it is said)
	// oxlint-disable-next-line ogygia/no-silent-failures -- broadcast_thaw never rejects (an outbox put never does)
	void broadcast_thaw(n.fed, {
		id: n.id || random.uuid(),
		hop: n.hop + 1,
		tags: n.tags === 'all' ? 'all' : local
	});
	return local.length;
}

async function serve_thaw(fed: Federation, event: RequestEvent): Promise<Response> {
	const { request, url } = event;
	const body = await read_capped_body(request, fed.max_body);
	if (body === 'too large') return json_error(413, 'body too large');
	if (body === 'unreadable') return json_error(400, 'the body did not arrive whole');

	// identify the SENDER by which peer's key verifies (its name prefixes the thawed tags)
	let sender: (Peer & { keys: readonly string[] }) | null = null;
	let sender_name = '';
	for (const [pname, peer] of fed.peers) {
		if (peer.keys.length === 0) continue;
		const v = verify_signed_request(
			{ publicKeys: peer.keys, audience: fed.audience, skewMs: fed.skew_ms },
			request,
			url,
			body
		);
		if (v) {
			sender = peer;
			sender_name = pname;
			break;
		}
	}
	if (!sender) return json_error(401, 'invalid or missing signature');

	let notice: Notice | null;
	try {
		notice = thaw_notice(JSON.parse(new TextDecoder().decode(body ?? new Uint8Array())));
		// oxlint-disable-next-line ogygia/no-silent-failures -- not JSON is not the notice's shape: refused just below
	} catch {
		notice = null;
	}
	// (not the notice's shape: refused, never asked again, never passed on — test/thaw-notice-shape)
	if (notice === null) return json_error(400, 'bad notice');
	const received: Received = { fed, ...notice, sender, sender_name };
	if (received.id && applied_notices.peek({ id: received.id })?.kind === 'kept')
		return json_response({ ok: true, deduped: true });
	try {
		const thawed = received.id ? await applied_notices.get(received) : await apply_thaw(received);
		return json_response({ ok: true, thawed });
	} catch {
		// not applied: no id kept and no "done", so the sender's retry of this notice is applied,
		// and nothing is passed on (#287)
		return json_error(503, 'thaw not applied');
	}
}

/** `p:<path>` → `p:<peer>:<path>`; `s:…`/`r:…` → `r:<peer>:…`; `a:…` → `a:<peer>`. */
type Notice = { id: string; hop: number; tags: string[] | 'all' };

/** A parsed notice as the notice it is (a field left out: none, hop 0, no tags), or null when any
 *  field is another type: `hop + 1` must stay a number the hop cap (federate.ts) can stop. */
function thaw_notice(v: unknown): Notice | null {
	if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
	const { id = '', hop = 0, tags = [] } = v as Record<string, unknown>;
	if (typeof id !== 'string' || !Number.isSafeInteger(hop) || (hop as number) < 0) return null;
	if (tags !== 'all' && !(Array.isArray(tags) && tags.every((t) => typeof t === 'string')))
		return null;
	return { id, hop: hop as number, tags: tags as string[] | 'all' };
}

function map_thaw_tags(peer: string, tags: string[] | 'all'): string[] {
	if (tags === 'all') return [];
	return tags.map((t) => {
		if (t.startsWith('p:')) return `p:${peer}:${t.slice(2)}`;
		if (t.startsWith('a:')) return `a:${peer}`;
		return `r:${peer}:${t}`;
	});
}

export type { Federation };
