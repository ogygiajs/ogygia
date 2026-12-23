/**
 * THE VARY RIG (internal/notes/FORMAL.md, "Rigs"): the real owner registry (plugin/owners.ts) and
 * read set (plugin/reads.ts: `ReadSet.vary`, `observe_reads`) driven along every step of the
 * design Vary (internal/formal/designs/Vary.tla).
 *
 * - The handle is made: a registry with `vary.cookies` `['c']` and `vary.headers`
 *   `['x-forwarded-user']` as the walk lists them, `vary.query` `['p']` or none, and one flags
 *   owner, or two of one prefix (`vary_owner_twice` refuses them). The flags owner is the rig's
 *   stand-in for `flags.owner` (prefix `flag@main:`, its state the cookie `og-a`, its varies carried
 *   by one entry of it, but `flag@main:panel`, shared, by the carrier `same`): its own code is
 *   @ogygia/flags', walked by its own rigs.
 * - A request comes with `og-a` holding `hero` and another entry, and `/p` or `/p?p=1`. The rig, as
 *   an edge, derives each request's key from the flag's carrier as `og-vary` would tell it.
 * - A render reads: the cookie `c` (`cookies.get`), the header (`headers.get`), the flag (its owner
 *   recomputes it, and the plugin notes it with its value), the shared flag (alike), a value a plugin notes whose owner
 *   cannot recompute it (`opaque:x`), or its URL's `p`. Each read is made on a fresh read set
 *   watched by `observe_reads`; the rig compares what it noted (with a value or none, keyed or per
 *   visitor) and what the registry says of its name (listed, recomputed, carried) with the design's
 *   `last`. The design does not say which read it took: several reads note alike, so the rig takes
 *   each read on each request and asks that one of them notes what the design's did.
 * - The page store warms an arm: the flags owner's `inputs` for it, recomputed through the
 *   registry.
 */
import { OgygiaError } from '../src/messages/server.ts';
import { OwnerRegistry, request_cookies } from '../src/plugin/owners.ts';
import { observe_reads, ReadSet } from '../src/plugin/reads.ts';
import type { VaryOwner } from '../src/plugin/vary.ts';
import { browser_owner } from '../src/server/request-model.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'Vary';

type Req = { hero: string; other: string; lq: boolean; resq: boolean; ek: unknown };
type Last = {
	kind: 'none' | 'read' | 'warm';
	noted: boolean;
	valued: boolean;
	keyed: boolean;
	recomputes: boolean;
	listed: boolean;
	carried: boolean;
	qvary: boolean;
	same: boolean;
	reqread: boolean;
	asked: string;
	got: string;
};
type State = {
	listed: string[];
	listq: boolean;
	reg: { at: 'none' | 'refused' | 'made'; owners: number };
	fc: string;
	reqs: Req[];
	last: Last;
};
export type Plan = { states: State[]; walks: number[][] };

const FLAG = 'flag@main:hero';
const SHARED = 'flag@main:panel';
const HEADER = 'x-forwarded-user';
const REVISION = 1;
const KINDS = ['cookie', 'header', 'flag', 'shared', 'opaque', 'query'] as const;

/** `og-a`'s entries: `name:revision:arm`, `|`-separated. */
function entry(cookie: string | undefined, name: string): string | undefined {
	for (const part of (cookie ?? '').split('|')) {
		const [n, rev, arm] = part.split(':');
		if (n === name && Number(rev) === REVISION) return arm;
	}
	return undefined;
}

function cookies_of(request: Request): Map<string, string> {
	const out = new Map<string, string>();
	for (const part of (request.headers.get('cookie') ?? '').split(';')) {
		const eq = part.indexOf('=');
		if (eq !== -1) out.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
	}
	return out;
}

/** The stand-in for a flags instance's owner. */
const flags_owner = (): VaryOwner => ({
	prefix: 'flag@main:',
	cookies: ['og-a'],
	// (its own state, read past every watch, as an owner reads it)
	recompute: (request, name) =>
		name === SHARED
			? 'on'
			: (entry(request_cookies(request).get('og-a'), name.slice('flag@main:'.length)) ?? 'a'),
	carrier: (name) =>
		name === SHARED
			? { same: true }
			: { edge: [{ cookie: 'og-a', entry: name.slice('flag@main:'.length), revision: REVISION }] },
	inputs: (name, value) => ({
		cookies: { 'og-a': `${name.slice('flag@main:'.length)}:${REVISION}:${value}` }
	})
});

/** One walk: the registry made, and its requests' parts. */
class Walk {
	registry: OwnerRegistry | null = null;
	refused = false;
	readonly reqs: { cookie: string; url: string; ek: string }[] = [];
	readonly s0: State;
	constructor(s0: State) {
		this.s0 = s0;
	}

	wire(n: number): void {
		try {
			const registry = new OwnerRegistry({
				cookies: this.s0.listed.includes('cookie') ? ['c'] : [],
				headers: this.s0.listed.includes('header') ? [HEADER] : [],
				query: this.s0.listq ? ['p'] : [],
				owners: n === 2 ? [flags_owner(), flags_owner()] : [flags_owner()],
				browser: browser_owner(),
				opted: true
			});
			registry.install();
			this.registry = registry;
		} catch (e) {
			if (!(e instanceof OgygiaError) || e.code !== 'vary_owner_twice') throw e;
			this.refused = true;
		}
	}

	/** The key an edge derives for a request from the flag's carrier. */
	edge_key(cookie: string): string {
		const carrier = this.registry!.carrier(FLAG);
		const cookies = new Map([['og-a', cookie]]);
		return JSON.stringify(
			(carrier?.edge ?? []).map((s) =>
				'entry' in s
					? entry(cookies.get(s.cookie), s.entry)
					: 'cookie' in s
						? cookies.get(s.cookie)
						: s
			)
		);
	}

	arrive(hero: string, other: string, lq: boolean): void {
		const cookie = `hero:${REVISION}:${hero}|other:${REVISION}:${other}`;
		this.reqs.push({
			cookie,
			url: lq ? 'https://app.test/p?p=1' : 'https://app.test/p',
			ek: this.edge_key(cookie)
		});
	}

	/** What a read of kind `k` on request `r` notes, and what the registry says of it. */
	async read(r: number, k: (typeof KINDS)[number]): Promise<Omit<Last, 'kind' | 'asked' | 'got'>> {
		const registry = this.registry!;
		const req = this.reqs[r]!;
		const request = new Request(req.url, {
			headers: { cookie: `c=1; og-a=${req.cookie}`, [HEADER]: 'u1' }
		});
		const url = new URL(req.url);
		const jar = cookies_of(request);
		const reads = new ReadSet();
		const noted: { name: string; valued: boolean }[] = [];
		const vary = reads.vary.bind(reads);
		reads.vary = (name, value) => {
			noted.push({ name, valued: value !== undefined });
			vary(name, value);
		};
		const event = {
			request,
			url,
			cookies: {
				get: (name: string) => jar.get(name),
				getAll: () => [...jar].map(([name, value]) => ({ name, value }))
			},
			locals: {},
			getClientAddress: () => '198.51.100.4'
		};
		observe_reads(event as never, reads);
		if (k === 'cookie') event.cookies.get('c');
		else if (k === 'header') request.headers.get(HEADER);
		else if (k === 'flag' || k === 'shared') {
			const name = k === 'flag' ? FLAG : SHARED;
			const value = await registry.owner(name)!.recompute!(request, name);
			reads.vary(name, value);
		} else if (k === 'opaque') reads.vary('opaque:x', 'v');
		else url.searchParams.get('p');
		const first = noted[0];
		const input = k === 'cookie' || k === 'header';
		return {
			noted: first !== undefined,
			valued: first?.valued ?? false,
			keyed: first !== undefined && reads.varies.get(first.name) !== null,
			recomputes: first !== undefined && registry.keyed(first.name),
			listed:
				!input || (k === 'cookie' ? registry.listed.cookie('c') : registry.listed.header(HEADER)),
			carried: first !== undefined && registry.carrier(first.name) !== undefined,
			qvary: first !== undefined && first.name.startsWith('query'),
			same: first !== undefined && registry.carrier(first.name)?.same === true,
			// (the stand-in reads nothing of the request for its shared flag; flags' tests hold its
			// own deciders to that)
			reqread: false
		};
	}

	/** The page store warms `arm`: the owner's inputs for it, recomputed. */
	async warm(arm: string): Promise<string> {
		const owner = this.registry!.owner(FLAG)!;
		const inputs = owner.inputs!(FLAG, arm)!;
		const cookie = Object.entries(inputs.cookies ?? {})
			.map(([n, v]) => `${n}=${v}`)
			.join('; ');
		return (await owner.recompute!(
			new Request('https://app.test/p', { headers: { cookie } }),
			FLAG
		))!;
	}
}

const LAST_FIELDS = [
	'noted',
	'valued',
	'keyed',
	'recomputes',
	'listed',
	'carried',
	'qvary',
	'same',
	'reqread'
] as const;
const same_last = (a: Partial<Last>, b: Last) => LAST_FIELDS.every((f) => a[f] === b[f]);
const fields = (l: Partial<Last>) =>
	JSON.stringify(Object.fromEntries(LAST_FIELDS.map((f) => [f, l[f]])));

type Step =
	| { kind: 'wire'; n: number }
	| { kind: 'arrive'; req: Req }
	| { kind: 'warm'; arm: string }
	| { kind: 'read' };

function step_of(s: State, t: State): Step {
	if (s.reg.at === 'none' && t.reg.at !== 'none')
		return { kind: 'wire', n: t.reg.at === 'refused' || t.reg.owners === 2 ? 2 : 1 };
	if (t.reqs.length > s.reqs.length) return { kind: 'arrive', req: t.reqs[t.reqs.length - 1]! };
	if (t.last.kind === 'warm') return { kind: 'warm', arm: t.last.asked };
	if (t.last.kind === 'read') return { kind: 'read' };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const describe_step = (step: Step) =>
	step.kind === 'wire'
		? `the handle is made with ${step.n} flags owner(s)`
		: step.kind === 'arrive'
			? `a request comes (hero ${step.req.hero}, other ${step.req.other}, listed query ${step.req.lq})`
			: step.kind === 'warm'
				? `the page store warms ${step.arm}`
				: 'a render reads';

/** Takes `step` on the code; what differs from the design's `t`, or null. */
async function take(w: Walk, step: Step, t: State): Promise<string | null> {
	if (step.kind === 'wire') {
		w.wire(step.n);
		const at = w.refused ? 'refused' : 'made';
		const owners = w.registry?.owners.filter((o) => o.prefix === 'flag@main:').length ?? 0;
		if (at !== t.reg.at) return `the registry was ${at}, the design's ${t.reg.at}`;
		if (owners !== t.reg.owners)
			return `${owners} owner(s) hold the flags prefix, the design ${t.reg.owners}`;
		return null;
	}
	if (step.kind === 'arrive') {
		w.arrive(step.req.hero, step.req.other, step.req.lq);
		const r = w.reqs.length - 1;
		const lq = w.registry!.listedQuery(new URL(w.reqs[r]!.url)).listed.length > 0;
		if (lq !== step.req.lq || lq !== step.req.resq)
			return `the resource ${lq ? 'holds' : 'lacks'} the listed query, the design's ${step.req.resq ? 'holds' : 'lacks'} it`;
		for (let a = 0; a < w.reqs.length; a++) {
			const code = w.reqs[a]!.ek === w.reqs[r]!.ek;
			const design = JSON.stringify(t.reqs[a]!.ek) === JSON.stringify(t.reqs[r]!.ek);
			if (code !== design)
				return `requests ${a + 1} and ${r + 1} ${code ? 'share' : 'differ in'} their edge key, in the design they ${design ? 'share' : 'differ in'} it`;
		}
		return null;
	}
	if (step.kind === 'warm') {
		const got = await w.warm(step.arm);
		return got === t.last.got
			? null
			: `warming ${step.arm} rendered ${got}, the design ${t.last.got}`;
	}
	const seen: string[] = [];
	for (let r = 0; r < w.reqs.length; r++)
		for (const k of KINDS) {
			const got = await w.read(r, k);
			if (same_last(got, t.last)) return null;
			seen.push(`${k} on ${r + 1}: ${fields(got)}`);
		}
	return `no read noted what the design's did, ${fields(t.last)}; the reads noted ${seen.join('; ')}`;
}

async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const w = new Walk(plan.states[path[0]!]!);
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
		const s0 = plan.states[path[0]!]!;
		const steps = path
			.slice(1)
			.map(
				(s, i) => `  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[s]!))}`
			);
		out.push(
			[d, `  listed ${JSON.stringify(s0.listed)}, listed query ${s0.listq}`, ...steps].join('\n')
		);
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
