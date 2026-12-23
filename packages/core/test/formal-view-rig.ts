/**
 * THE VIEW RIG (internal/notes/FORMAL.md, "Rigs"): core's views (server/view.ts) driven along every
 * step of the design View (internal/formal/designs/View.tla): the view origin tells an owner at the
 * request scope's end, through the real answer path (`answer`, as `owned()` calls it), and the real
 * ingest of edge hits (`ViewIngest`, `app.views.ingest`), with the real chains (`request_origin`,
 * `seed_chain`) and the app's visitor (`visitor_bot`).
 *
 * - The app: one vary owner `f:` (the rig's stand-in for flags' owner), which recomputes `f:x` from
 *   the browser id (`og-vid`), and records each view it is told as its exposure: the view's chain id
 *   (`requestOrigin(view.request).id`, flags' exposure id names it), its request and part, whether
 *   it carries the visitor's real value, and whether the log or origin told it. The visitor is a
 *   crawler when its user-agent says so.
 * - A visitor's request reaches the edge (the target sends `og-rid` or not, as the design's `rids`):
 *   a miss is served by origin, its page and (when its include rendered) its hole, each with the
 *   edge's `og-rid` (`r<r>`, `r<r>.i1`, as `normaliseRid` leaves a ray id) on a connection whose
 *   edge proof holds. A request reaching origin directly carries an `og-rid` naming another
 *   request, with no edge proof.
 * - The CDN (the rig) keeps the records the design's `log` holds, and delivers a request's records
 *   as the design does, as the log lines its CDN writes: where the target sends `og-rid`,
 *   Cloudflare's (one Workers Trace Events line of the invocation's records, page first with its
 *   `n`, and the `http_requests` line of the Worker's own Cache API lookup); where it sends none,
 *   Akamai's (one DataStream line per request, the record in its custom field, and a node read's
 *   line with none). Each record is the edge half's `logRecord`: its id, its cache result, its
 *   `og-key` (the visitor's value, another, or none: then origin's walk, the rig's stand-in for the
 *   page store's `VaryStore.walk`, which the VaryTree rig walks), the logged `og-vid`, user-agent
 *   and, for a hole whose include fell back, `e=throw`.
 * - The receiver is postrender's own (`read_log_batch`, `hand_on`, packages/postrender/src/
 *   views.ts, which `store.views()` runs): its target's `LogCaps` parse the lines, it counts what
 *   the delivery lost, and hands the hits to the real ingest.
 *
 * After each step the rig compares the exposures (their ids, mapped to the design's, their request,
 * part, value and source), what each delivery lost (one record or none, as the design's `losses`
 * counts it) and how many lossy deliveries were said (`view_record_lost`, once per streak: a
 * delivery is said when its streak was) with the design's `exp`, `losses` and `said`.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { facts_of } from '../src/plugin/facts.ts';
import { OwnerRegistry, request_cookies } from '../src/plugin/owners.ts';
import { end_request_scope, request_scope } from '../src/plugin/request-scope.ts';
import type { VaryOwner } from '../src/plugin/vary.ts';
import { islands_endpoint } from '../src/server/endpoint.ts';
import {
	answer,
	app_vary,
	browser_owner,
	DEFAULT_VID,
	install_model,
	request_origin,
	seed_chain,
	visitor_bot
} from '../src/server/request-model.ts';
import { ViewIngest } from '../src/server/view.ts';
// (postrender's receiver and the edge half's record writer import no core: a test-only edge back)
import { logRecord, type LogFields } from '../../postrender/src/edge/record.ts';
import { akamai_log, cloudflare_log, hand_on, read_log_batch } from '../../postrender/src/views.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'View';

type Req = { via: string; cache: string; key: string; bot: boolean; hole: string };
type Rec = { r: number; part: string; cache: string; key: string; bot: boolean; hole: string };
type Exp = { id: [string, number, string]; r: number; part: string; right: boolean; via: string };
type State = {
	rids: 'sent' | 'none';
	reqs: Req[];
	log: Rec[];
	made: Rec[];
	got: Rec[];
	exp: Exp[];
	losses: number;
	said: number;
};
export type Plan = { states: State[]; walks: number[][] };

const VARY = 'f:x';
const VID = 'Q9visitor0001';
/** The visitor's real value (what `f:` recomputes from its `og-vid`), and another. */
const REAL = 'v1';
const OTHER = 'v2';
const BOT_UA = 'ExampleBot/1.0';
const HUMAN_UA = 'Mozilla/5.0';

type Step =
	| { kind: 'edge'; r: number; q: Req }
	| { kind: 'direct'; r: number; q: Req; f: number }
	| { kind: 'lose'; recs: Rec[] }
	| { kind: 'deliver'; r: number; batch: Rec[]; lost: number };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The step from `s` to `t`. */
function step_of(s: State, t: State): Step {
	if (t.reqs.length > s.reqs.length) {
		const r = t.reqs.length;
		const q = t.reqs[r - 1]!;
		if (q.via === 'edge') return { kind: 'edge', r, q };
		// (the `og-rid` it carries names request f: the design shows it only where origin took it)
		const took = t.exp.find((e) => e.r === r && e.via === 'origin' && e.id[0] === 'r');
		return { kind: 'direct', r, q, f: took?.id[1] ?? (r > 1 ? 1 : r) };
	}
	if (t.got.length > s.got.length) {
		const fresh = t.got.filter((x) => !s.got.some((y) => same(x, y)));
		const r = fresh[0]!.r;
		return { kind: 'deliver', r, batch: s.log.filter((x) => x.r === r), lost: t.losses - s.losses };
	}
	return { kind: 'lose', recs: s.log.filter((x) => !t.log.some((y) => same(x, y))) };
}

function describe_step(step: Step): string {
	if (step.kind === 'edge')
		return `request ${step.r} reaches the edge (${step.q.cache}, key ${step.q.key}, ${step.q.bot ? 'a crawler' : 'a visitor'}, include ${step.q.hole})`;
	if (step.kind === 'direct')
		return `request ${step.r} reaches origin directly with og-rid R${step.f} (${step.q.bot ? 'a crawler' : 'a visitor'})`;
	if (step.kind === 'lose')
		return `the CDN drops ${step.recs.map((x) => `${x.part} of ${x.r}`).join(', ')}`;
	return `the CDN delivers request ${step.r}'s records`;
}

/** One walk's app: its owner, what it was told, the ingest, and the deliveries said. */
class Walk {
	readonly told: Exp[] = [];
	readonly #registry: OwnerRegistry;
	readonly #ingest: ViewIngest;
	/** what each chain id names, for an id core made itself */
	readonly #chains = new Map<string, { r: number; part: string }>();
	readonly #rids: 'sent' | 'none';
	said = 0;
	#streak = false;

	constructor(rids: 'sent' | 'none') {
		this.#rids = rids;
		const owner: VaryOwner = {
			prefix: 'f:',
			recompute: (request) => (request_cookies(request).get('og-vid') === VID ? REAL : undefined),
			viewed: (view, varies) => {
				const id = request_origin(view.request).id;
				const at = this.#where(id);
				this.told.push({
					id: at.id,
					r: at.r,
					part: at.part,
					right: varies.get(VARY) === REAL,
					via: view.served === 'edge' ? 'log' : 'origin'
				});
			}
		};
		this.#registry = new OwnerRegistry({ owners: [owner], browser: browser_owner(), opted: true });
		install_model({
			registry: this.#registry,
			visitor: (e) => ({ bot: (e.request.headers.get('user-agent') ?? '').includes('Bot') }),
			vid: DEFAULT_VID,
			secure: true
		});
		this.#ingest = new ViewIngest({
			registry: () => this.#registry,
			bot: visitor_bot,
			walk: async (_resource, request) => {
				const value = request_cookies(request).get('og-vid') === VID ? REAL : undefined;
				return { names: [VARY], get: (name) => (name === VARY ? value : undefined) };
			},
			seed: seed_chain,
			resource: (url) => url.pathname
		});
	}

	/** The design's id, request and part of a chain id. */
	#where(id: string): { id: [string, number, string]; r: number; part: string } {
		const m = /^([rls])(\d+)(\.i1)?$/.exec(id);
		if (m !== null) {
			const r = Number(m[2]);
			const ns = m[1]!;
			const part = ns === 's' ? 'sub' : m[3] ? 'hole' : 'page';
			return { id: [ns, r, part], r, part: part === 'sub' ? 'page' : part };
		}
		const at = this.#chains.get(id) ?? { r: 0, part: '?' };
		return { id: ['c', at.r, at.part], ...at };
	}

	/** Origin answers part `part` of request r: its render reads `f:x`, and its scope ends. */
	#serve(r: number, part: 'page' | 'hole', ua: string, rid: string | null, proof: boolean): void {
		const path = part === 'hole' ? islands_endpoint() : '/p';
		const url = new URL(path, 'https://app.test');
		const headers: Record<string, string> = { cookie: `og-vid=${VID}`, 'user-agent': ua };
		if (rid !== null) headers['og-rid'] = rid;
		const request = new Request(url, { headers });
		const facts = facts_of(request);
		facts.edgeProof = proof;
		const id = request_origin(request).id;
		if (!this.#chains.has(id)) this.#chains.set(id, { r, part });
		app_vary(request, VARY, REAL);
		answer({ request, url, isDataRequest: false } as unknown as RequestEvent, new Response('ok'));
		facts.ended = 'body';
		end_request_scope(request_scope(request));
	}

	edge(r: number, q: Req): void {
		if (q.cache !== 'origin') return;
		const ua = q.bot ? BOT_UA : HUMAN_UA;
		const sent = this.#rids === 'sent';
		this.#serve(r, 'page', ua, sent ? `r${r}` : null, true);
		if (q.hole === 'ok') this.#serve(r, 'hole', ua, sent ? `r${r}.i1` : null, true);
	}

	direct(r: number, q: Req, f: number): void {
		this.#serve(r, 'page', q.bot ? BOT_UA : HUMAN_UA, `r${f}`, false);
	}

	/** The CDN delivers request r's records as its log lines; postrender's receiver reads them and
	 *  hands them to the real ingest. What the receiver counted lost. */
	async deliver(r: number, batch: readonly Rec[]): Promise<number> {
		const log = this.#rids === 'sent' ? cloudflare_log : akamai_log;
		const read = read_log_batch(log_lines(this.#rids, r, batch), log);
		const before = warned_lost;
		await hand_on(read, (hits, o) => this.#ingest.ingest(hits, o));
		if (read.lost === 0) this.#streak = false;
		else {
			if (warned_lost > before) this.#streak = true;
			if (this.#streak) this.said++;
		}
		return read.lost;
	}
}

const AT = 1_700_000_000_000;

/** A record as the edge half writes it, for request r's part `part`. */
function record_of(x: Rec, rid: string | null, n?: number): string {
	const f: LogFields = {
		rid,
		kind: x.part === 'hole' ? 'hole' : 'page',
		depth: 1,
		vid: VID,
		a: null,
		key: x.key === 'none' ? null : `l.%2Fp&f%3Ax;x1a=${x.key === 'right' ? REAL : OTHER}`,
		error: x.part === 'hole' && x.hole === 'throw' ? 'throw' : null
	};
	// (Cloudflare's record is the only line: it carries what the other CDNs' logs say themselves)
	if (rid === null) return logRecord(f, 1_000);
	return logRecord(
		{
			...f,
			cache: x.cache === 'origin' ? 'origin' : 'hit',
			...(n === undefined ? {} : { n }),
			path: x.part === 'hole' ? '/hole' : '/p',
			status: 200,
			ua: x.bot ? BOT_UA : HUMAN_UA,
			at: AT + x.r
		},
		2_000
	);
}

/** Request r's records as its CDN logs them: Cloudflare's invocation line (page record first, with
 *  the hole records it wrote) and its Cache API lookup's `http_requests` line, or Akamai's
 *  DataStream line per request and a node read's line with no record. */
function log_lines(rids: 'sent' | 'none', r: number, batch: readonly Rec[]): string[] {
	const page = batch.find((x) => x.part === 'page');
	const hole = batch.find((x) => x.part === 'hole');
	const sub = batch.some((x) => x.part === 'sub');
	if (rids === 'sent') {
		const records = [
			...(page ? [record_of(page, `r${r}`, 1)] : []),
			...(hole ? [record_of(hole, `r${r}.i1`)] : [])
		];
		return [
			...(records.length
				? [
						JSON.stringify({
							Outcome: 'ok',
							Logs: records.map((m) => ({ Level: 'log', Message: [m], TimestampMs: AT + r }))
						})
					]
				: []),
			...(sub
				? [JSON.stringify({ ClientRequestSource: 'edgeWorkerCacheAPI', RayID: `s${r}` })]
				: [])
		];
	}
	const line = (x: Rec | null, id: string, custom: string) =>
		JSON.stringify({
			reqId: id,
			cacheStatus: x === null || x.cache === 'origin' ? '0' : '1',
			reqPath: x === null ? '/node' : '/p',
			reqHost: 'app.test',
			statusCode: 200,
			UA: encodeURIComponent(x?.bot ? BOT_UA : HUMAN_UA),
			reqTimeSec: String((AT + r) / 1000),
			customField: custom
		});
	return [
		...(page ? [line(page, `l${r}`, record_of(page, null))] : []),
		...(sub ? [line(null, `s${r}`, '')] : [])
	];
}

let warned_lost = 0;
const warn = console.warn;
console.warn = (...args: unknown[]) => {
	if (args.some((a) => String(a).includes('view_record_lost'))) {
		warned_lost++;
		return;
	}
	if (args.some((a) => /view_(key_mismatch|unwalkable|record_truncated)/.test(String(a)))) return;
	warn(...args);
};

const key_of = (e: Exp) => JSON.stringify([e.id, e.r, e.part, e.right, e.via]);
const set_of = (exp: readonly Exp[]) => [...new Set(exp.map(key_of))].sort();

/** Takes `step` on the code; what differs from the design's `t`, or null. */
async function take(w: Walk, step: Step, t: State): Promise<string | null> {
	if (step.kind === 'edge') w.edge(step.r, step.q);
	else if (step.kind === 'direct') w.direct(step.r, step.q, step.f);
	else if (step.kind === 'deliver') {
		const lost = await w.deliver(step.r, step.batch);
		if ((lost > 0 ? 1 : 0) !== step.lost)
			return `the receiver counted ${lost} records lost, the design ${step.lost} lossy deliveries`;
	}
	const got = set_of(w.told);
	const design = set_of(t.exp);
	if (!same(got, design))
		return `the exposures are ${got.join(' ')}, the design's ${design.join(' ')}`;
	if (w.told.length !== got.length)
		return `an exposure was told twice: ${w.told.map(key_of).join(' ')}`;
	if (w.said !== t.said)
		return `${w.said} lossy deliveries were said, the design ${t.said} (of ${t.losses} lost)`;
	return null;
}

async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const w = new Walk(plan.states[path[0]!]!.rids);
	for (let i = 1; i < path.length; i++) {
		const t = plan.states[path[i]!]!;
		const step = step_of(plan.states[path[i - 1]!]!, t);
		const d = await take(w, step, t);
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
		out.push([d, `  og-rid ${plan.states[path[0]!]!.rids}`, ...steps].join('\n'));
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
