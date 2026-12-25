/**
 * THE VERDICT RIG (internal/notes/FORMAL.md, "Rigs"): core's answer path (`answer`, as `owned()`
 * calls it for every answer) driven along every step of the design Verdict
 * (internal/formal/designs/Verdict.tla). The design's one step is an answer leaving, set up as it
 * is made; the rig sets each one up as the app, an owner and the page store would:
 *
 * - what it read: an owner's persisted state (`personal`: the owner's `persist` gives a line),
 *   nothing, a per-visitor vary, or a vary `k:a` of an owner that recomputes it, carried `same`
 *   (the same for every request), or keyed by the cookie `k`, the header `x-h`, or nothing (an
 *   origin-only rule);
 * - its URL: `/p`, or `/p?page=2` with `vary.query` listing `page`;
 * - what the edge keyed (`facts.edge`, `facts.edgeProof`): nothing; the value origin read with this
 *   build's source hash; another value; another hash; or the value and hash on a connection whose
 *   proof did not hold; and the resource, `/p?page=2` when the query is proved, `/p?page=3` not;
 * - the page store's grant (`facts.grant`): none, refused, or `s-maxage=300, stale-if-error=600`
 *   with the proving edge's own header (`og-edge-cache`) when it has one. The store caps that
 *   header at the stored copy's `until` itself: core cannot read a header it does not know;
 * - the app's `cache-control` (`facts.appCacheControl`, and on the response): none, `max-age=60`,
 *   `public, max-age=60`, or `private, max-age=60`;
 * - the response: plain, one whose headers throw on a write (a fetched `Response`), or a 304;
 * - whether the keyed or same vary's value changes in 30 s (`changesAt`, and the grant's `until`).
 *
 * After the step the rig compares the headers that left (`cache-control`'s visibility, `max-age`,
 * `s-maxage` and `stale-if-error`, the `Vary` values, the edge header's lifetime) with the design's
 * `final` and `verdict` (the code writes its verdict last, so the two are one), and whether core
 * rebuilt the response. Only `answer` writes `cache-control` in the code, so its writers are core.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { facts_of, type Grant } from '../src/plugin/facts.ts';
import { OwnerRegistry } from '../src/plugin/owners.ts';
import type { Carrier, VaryOwner } from '../src/plugin/vary.ts';
import {
	answer,
	app_vary,
	browser_owner,
	DEFAULT_VID,
	install_model
} from '../src/server/request-model.ts';
import { source_hash } from '../src/server/verdict.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'Verdict';

type Input = {
	key: 'personal' | 'nokey' | 'perv' | 'same' | 'cookie' | 'header' | 'bare';
	query: 'none' | 'proved' | 'unproved';
	edge: 'none' | 'equal' | 'value' | 'hash' | 'unproven';
	grant: 'null' | 'grant' | 'refused';
	app: 'none' | 'maxage' | 'public' | 'private';
	targeted: boolean;
	resp: 'plain' | 'immutable' | 'notmod';
	soon: boolean;
};
type CC = { vis: string; ma: number; sma: number; sie: number };
type H = { cc: CC; vary: string[]; tgt: number };
type State = {
	done: boolean;
	i: Input;
	verdict: H;
	final: H;
	writers: string[];
	rebuilt: boolean;
};
export type Plan = { states: State[]; walks: number[][] };

const GRANT_TTL = 300;
const GRANT_SIE = 600;
const LEFT_MS = 30_000;
const EDGE_HEADER = 'og-edge-cache';
const VARY = 'k:a';

/** The walk being taken: the owner reads it. */
let now_input: Input | null = null;

const CARRIERS: Record<string, Carrier | undefined> = {
	cookie: { edge: [{ cookie: 'k' }] },
	header: { edge: [{ header: 'x-h' }] },
	bare: undefined,
	same: { same: true }
};

/** The owner of `k:`: it recomputes its vary, carries it as the walk says, may change it soon,
 *  and persists state when the walk read some. */
const OWNER: VaryOwner = {
	prefix: 'k:',
	recompute: () => 'v',
	carrier: () => CARRIERS[now_input!.key],
	changesAt: () => (now_input!.soon ? Date.now() + LEFT_MS : undefined),
	persist: () =>
		now_input!.key === 'personal'
			? [{ name: 'og-s', value: '1', maxAge: 60, httpOnly: true, sameSite: 'lax', why: 'rig' }]
			: []
};

let installed = false;
function install(): void {
	if (installed) return;
	installed = true;
	install_model({
		registry: new OwnerRegistry({
			owners: [OWNER],
			query: ['page'],
			browser: browser_owner(),
			opted: true
		}),
		visitor: undefined,
		vid: DEFAULT_VID,
		secure: true
	});
}

const APP_CC: Record<Input['app'], string | null> = {
	none: null,
	maxage: 'max-age=60',
	public: 'public, max-age=60',
	private: 'private, max-age=60'
};

/** A response whose headers throw on a write, as a fetched one's do. */
function immutable(body: string, headers: Headers): Response {
	const res = new Response(body, { headers });
	const locked = new Proxy(res.headers, {
		get(target, prop) {
			if (prop === 'set' || prop === 'append' || prop === 'delete')
				return () => {
					throw new TypeError('immutable');
				};
			const v = Reflect.get(target, prop, target) as unknown;
			return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
		}
	});
	Object.defineProperty(res, 'headers', { value: locked });
	return res;
}

/** The answer of input `x`, set up as it is made, and what left. */
function leave(x: Input): { out: Response; rebuilt: boolean } {
	install();
	now_input = x;
	const url = new URL(x.query === 'none' ? 'https://app.test/p' : 'https://app.test/p?page=2');
	const request = new Request(url);
	const event = { request, url } as unknown as RequestEvent;
	const keyed = x.key === 'cookie' || x.key === 'header' || x.key === 'bare';
	if (keyed || x.key === 'same') app_vary(request, VARY, 'v');
	else if (x.key === 'perv') app_vary(request, 'u:x');
	const facts = facts_of(request);
	const carrier = CARRIERS[x.key];
	const hash = keyed ? source_hash(VARY, carrier, DEFAULT_VID) : '';
	facts.edgeProof = x.edge !== 'unproven';
	facts.edge =
		x.edge === 'none'
			? null
			: {
					varies: new Map(keyed ? [[VARY, x.edge === 'value' ? 'w' : 'v']] : []),
					sources: new Map(keyed ? [[VARY, x.edge === 'hash' ? 'zz' : hash]] : []),
					resource: x.query === 'unproved' ? '/p?page=3' : url.pathname + url.search
				};
	const soon = x.soon && (keyed || x.query !== 'none' || x.key === 'same');
	const ttl = soon ? Math.min(GRANT_TTL, LEFT_MS / 1000) : GRANT_TTL;
	const grant: Grant = {
		sMaxage: GRANT_TTL,
		sie: GRANT_SIE,
		headers: x.targeted ? { [EDGE_HEADER]: `max-age=${ttl}` } : {},
		tags: [],
		targeted: x.targeted,
		until: soon ? Date.now() + LEFT_MS : undefined
	};
	facts.grant = x.grant === 'null' ? null : x.grant === 'refused' ? 'refused' : grant;
	const app = APP_CC[x.app];
	facts.appCacheControl = app;
	const headers = new Headers(app === null ? {} : { 'cache-control': app });
	const res =
		x.resp === 'notmod'
			? new Response(null, { status: 304, headers })
			: x.resp === 'immutable'
				? immutable('page', headers)
				: new Response('page', { headers });
	const out = answer(event, res);
	return { out, rebuilt: out !== res };
}

/** The headers that left, as the design writes them. */
function headers_of(res: Response): H {
	const cc: CC = { vis: 'none', ma: -1, sma: -1, sie: -1 };
	const names = new Set<string>();
	for (const part of (res.headers.get('cache-control') ?? '').split(',')) {
		const [name, value] = part.trim().toLowerCase().split('=') as [string, string | undefined];
		names.add(name);
		if (name === 'max-age') cc.ma = Number(value);
		if (name === 's-maxage') cc.sma = Number(value);
		if (name === 'stale-if-error') cc.sie = Number(value);
	}
	cc.vis = names.has('no-store')
		? 'nostore'
		: names.has('public')
			? 'public'
			: names.has('private')
				? 'private'
				: 'none';
	const vary = (res.headers.get('vary') ?? '')
		.split(',')
		.map((v) => v.trim())
		.filter((v) => v !== '');
	const edge = res.headers.get(EDGE_HEADER);
	const tgt = edge === null ? -1 : Number(/max-age=(\d+)/.exec(edge)?.[1] ?? -1);
	return { cc, vary, tgt };
}

const key_of = (h: H) => JSON.stringify({ cc: h.cc, vary: [...h.vary].sort(), tgt: h.tgt });

/** Takes the answer of `s` on the code; what differs from the design's `t`, or null. */
function take(s: State, t: State): string | null {
	const { out, rebuilt } = leave(s.i);
	const got = headers_of(out);
	if (key_of(got) !== key_of(t.final)) return `left ${key_of(got)}, the design ${key_of(t.final)}`;
	if (key_of(got) !== key_of(t.verdict))
		return `the verdict wrote ${key_of(got)}, the design's table ${key_of(t.verdict)}`;
	if (rebuilt !== t.rebuilt)
		return `the code ${rebuilt ? 'rebuilt' : 'kept'} the response, the design ${t.rebuilt ? 'rebuilt' : 'kept'} it`;
	if (JSON.stringify([...t.writers].sort()) !== '["core"]')
		return `core alone wrote cache-control, the design's writers ${JSON.stringify(t.writers)}`;
	return null;
}

/** Walks `path` of `plan`; what differed, or null. */
function walk(plan: Plan, path: number[]): string | null {
	for (let i = 1; i < path.length; i++) {
		const d = take(plan.states[path[i - 1]!]!, plan.states[path[i]!]!);
		if (d !== null) return `step ${i} (the answer leaves): ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk's input. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const started = performance.now();
	const out: string[] = [];
	for (const path of plan.walks) {
		const d = walk(plan, path);
		if (d === null) continue;
		out.push(`${d}\n  input ${JSON.stringify(plan.states[path[0]!]!.i)}`);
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
