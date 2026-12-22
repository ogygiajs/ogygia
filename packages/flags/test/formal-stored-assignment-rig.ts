/**
 * THE STORED RIG (internal/notes/FORMAL.md, "Rigs"): a real instance's `og-a` (origin's read and
 * write, packages/flags/src/stored.ts, through a real session's persist), the edge's `readEntry`
 * and `decidePure`'s source form (packages/flags/src/pure.ts), and the instance's members load
 * (packages/flags/src/instance.ts) over two declaring modules, driven along every step of the design
 * StoredAssignment (internal/formal/designs/StoredAssignment.tla), comparing the cookie the browser
 * holds, each module's evaluation, B's wait on `catalog()`, the members load and what the last
 * request decided and the edge extracted, with the design's state after each step.
 *
 * Each walk defines a fresh instance with `stored({ secret, maxEntries: 2 })` first and a local
 * adapter `fresh` that handles `a` and `b` (so they are kept by record) and answers the design's
 * fresh variant, and declares the pure flag `p` at its top. Modules A and B are the rig's: each
 * evaluates once, from the load (the members loader's import, which waits until the design imports
 * it) or from its route (a request, or B's route first), declaring `a` or `b` at its member's
 * revision; B's top level may await `catalog()`. The load is the instance's own (its bound is the
 * fake clock moved `MEMBERS_BOUND_MS`). A request that starts the load is a test request whose
 * session starts it; it decides at the design's next request. The cookie starts holding `b` and `x`
 * signed by the first secret or by one no instance lists. A rotation puts a new first secret in
 * the instance's list (the deployed process's config), a revision declares the member again at it,
 * a week moves the requests' clock.
 */
import { vi } from 'vitest';
import { defineAdapter, defineFlags, stored, type Decision, type Query } from '../src/index.ts';
import { decl_of, instance_of, MEMBERS_BOUND_MS } from '../src/instance.ts';
import { decidePure, decidePureSource, readEntry } from '../src/pure.ts';
import { decode, encode, week_of } from '../src/stored.ts';
import { testRequest, type TestRequest } from '../src/testing.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'StoredAssignment';

type Es = Record<string, { on: boolean; v: string; r: number; wk: number }>;
type Last = {
	kind: string;
	n: string;
	v: string;
	used: boolean;
	ext: (string | number)[];
	pf: string;
	ps: string;
};
type State = {
	gen: number;
	rv: Record<string, number>;
	now: number;
	ck: { sig: number; es: Es };
	mods: Record<string, string>;
	ld: string;
	mlist: string[];
	waits: boolean;
	wt: string;
	pend: boolean;
	last: Last;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const DAY = 86_400_000;
/** The design's week 0: the start of a week, so its requests stamp `W0`. */
const BASE = 2900 * 7 * DAY;
const W0 = week_of(BASE);
const SECRETS = ['', 's1', 's2'];
const FORGER = 'not-listed';
const NAME_OF: Record<string, string> = { A: 'a', B: 'b' };

const flush = async () => {
	for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r));
};

// oxlint-disable-next-line typescript/no-implied-eval -- the shipped source text is what the edge evaluates; the rig evaluates it the same way
const source = new Function(`${decidePureSource}; return decidePure;`)() as typeof decidePure;

type Flags = ReturnType<typeof defineFlags> & {
	flag(n: string, w: Record<string, number>, o?: object): object;
	catalog(): Promise<unknown>;
};

/** A declaring module of the rig's. */
class Mod {
	status = 'unrun';
	/** The load's import reaches it. */
	readonly reached = Promise.withResolvers<void>();
	#run: Promise<void> | null = null;
	readonly name: string;
	readonly rig: Rig;

	constructor(rig: Rig, name: string) {
		this.rig = rig;
		this.name = name;
	}

	/** Evaluates the module once, in the caller's context. */
	run(via: 'load' | 'route'): Promise<void> {
		this.reached.resolve();
		if (this.#run) return this.#run;
		this.status = 'evaluating';
		this.#run = (async () => {
			this.rig.declare(NAME_OF[this.name]!);
			if (this.name === 'B' && this.rig.waits) {
				this.rig.wt = via;
				try {
					await this.rig.flags.catalog();
					this.rig.wt = 'answered';
				} catch (e) {
					this.rig.wt = 'threw';
					this.status = 'threw';
					throw e;
				}
			}
			this.status = 'done';
		})();
		this.#run.catch(() => {});
		return this.#run;
	}
}

type Obs = {
	n: string;
	v: string;
	used: boolean;
	ext: string[];
	pf: string;
	pd: string;
	ps: string;
};

class Rig {
	flags!: Flags;
	secrets!: string[];
	waits = false;
	wt = 'none';
	vf = 'control';
	week = 0;
	cookie: string | undefined;
	readonly rv: Record<string, number> = { a: 0, b: 0 };
	readonly members: Record<string, object> = {};
	readonly mods: Record<string, Mod> = {};
	load: { state: string } | null = null;
	pending: TestRequest | null = null;
	last: Obs | null = null;
	browser = '';
	p!: object;

	start(first: State, key: number): void {
		this.waits = first.waits;
		this.cookie = encode(
			[
				{ name: 'b', variant: 'treat', revision: 0, week: W0 },
				{ name: 'x', variant: 'treat', revision: 0, week: W0 }
			],
			first.ck.sig === 0 ? FORGER : SECRETS[first.ck.sig]!
		);
		const fresh = defineAdapter({
			name: 'fresh',
			decide: {
				local: true,
				needs: 'none',
				handles: ['a', 'b'],
				run: (queries: readonly Query[]) =>
					Object.fromEntries(queries.map((q) => [q.name, this.vf]))
			}
		});
		this.flags = defineFlags({
			id: 'rig',
			adapters: [stored({ secret: ['s1'], maxEntries: 2 }), fresh]
		}) as unknown as Flags;
		this.secrets = instance_of(this.flags).stored!.secrets as string[];
		this.p = this.flags.flag('p', { control: 1, treat: 1 });
		void testRequest(this.flags, {}).end();
		for (const m of ['A', 'B']) this.mods[m] = new Mod(this, m);
		instance_of(this.flags).set_members_loader(async () => ({
			modules: Object.fromEntries(
				Object.values(this.mods).map((m) => [
					m.name,
					async () => {
						await m.reached.promise;
						await m.run('load');
					}
				])
			)
		}));
		this.browser = id_of(decl_of(this.p).program!, key);
	}

	now(): number {
		return BASE + this.week * 7 * DAY + 3_600_000;
	}

	declare(n: string): void {
		this.members[n] = this.flags.flag(n, { control: 1, treat: 1 }, { revision: this.rv[n] });
	}

	track(p: Promise<{ state: string }>): void {
		const t = { state: 'pending' };
		void p.then((r) => (t.state = r.state));
		this.load = t;
	}

	request(): TestRequest {
		return testRequest(this.flags, {
			browser: this.browser,
			cookies: this.cookie === undefined ? {} : { 'og-a': this.cookie },
			now: this.now()
		});
	}

	async step(step: Step): Promise<void> {
		switch (step.kind) {
			case 'load': {
				this.pending = this.request();
				const s = instance_of(this.flags).session_of(this.pending.event)!;
				this.track(s.members());
				break;
			}
			case 'route-first':
				void this.mods.B!.run('route');
				if (this.load?.state !== 'pending') this.track(instance_of(this.flags).members());
				break;
			case 'import':
				this.mods[step.m]!.reached.resolve();
				break;
			case 'settle':
				break;
			case 'expire':
				await vi.advanceTimersByTimeAsync(MEMBERS_BOUND_MS);
				break;
			case 'rotate':
				this.secrets.splice(0, this.secrets.length, 's2', 's1');
				break;
			case 'revise': {
				this.rv[step.n] = 1;
				const m = this.mods[step.n === 'a' ? 'A' : 'B']!;
				if (m.status !== 'unrun') this.declare(step.n);
				break;
			}
			case 'week':
				this.week = 1;
				break;
			case 'request': {
				const mod = this.mods[step.r]!;
				if (mod.status === 'unrun') await mod.run('route');
				this.vf = step.vf;
				const t = this.pending ?? this.request();
				this.pending = null;
				const n = NAME_OF[step.r]!;
				const before = this.cookie;
				const d = await this.flags.decisions(t.event, {
					m: this.members[n] as never,
					p: this.p as never
				});
				const line = t.answer()['og-a'];
				if (line !== undefined) this.cookie = line;
				await t.end();
				const program = decl_of(this.p).program!;
				const ext = readEntry(before, n, this.rv[n]!, this.now());
				this.last = {
					n,
					v: (d.m as Decision).variant,
					used: (d.m as Decision).by === 'stored',
					ext: ext === undefined ? [] : [ext],
					pf: decidePure(program, this.browser, this.now()),
					pd: (d.p as Decision).variant,
					ps: source(program, this.browser, this.now())
				};
				break;
			}
		}
		await flush();
	}
}

const IDS = new Map<string, string>();
/** A browser id whose pure decision of `p` is the design's for key `k` (2: treat, else control). */
function id_of(program: NonNullable<ReturnType<typeof decl_of>['program']>, k: number): string {
	const want = k === 2 ? 'treat' : 'control';
	const at = `${k}`;
	let id = IDS.get(at);
	if (id !== undefined) return id;
	for (let n = 0; ; n++)
		if (decidePure(program, `browser-k${k}-${n}`, BASE) === want) {
			id = `browser-k${k}-${n}`;
			break;
		}
	IDS.set(at, id);
	return id;
}

type Step =
	| { kind: 'load' | 'route-first' | 'settle' | 'expire' | 'rotate' | 'week' }
	| { kind: 'import'; m: string }
	| { kind: 'revise'; n: string }
	| { kind: 'request'; r: string; vf: string };

function step_of(s: State, t: State): Step {
	if (t.gen !== s.gen) return { kind: 'rotate' };
	if (t.now !== s.now) return { kind: 'week' };
	for (const n of ['a', 'b']) if (t.rv[n] !== s.rv[n]) return { kind: 'revise', n };
	if (t.pend && !s.pend) return { kind: 'load' };
	if (s.mods.B === 'unrun' && t.mods.B === 'evaluating' && t.wt === 'route')
		return { kind: 'route-first' };
	if (s.ld === 'loading' && t.ld === 'complete') return { kind: 'settle' };
	if (s.ld === 'loading' && t.ld === 'incomplete') return { kind: 'expire' };
	if (s.ld === 'loading')
		for (const m of ['A', 'B']) if (s.mods[m] !== t.mods[m]) return { kind: 'import', m };
	const r = t.last.n === 'a' ? 'A' : 'B';
	return { kind: 'request', r, vf: t.last.used ? 'control' : t.last.v };
}

function cookie_differs(rig: Rig, t: State): string | null {
	const sig = [1, 2].find((g) => decode(rig.cookie, [SECRETS[g]!]).state === 'ok') ?? 0;
	if (sig !== t.ck.sig) return `the cookie is signed by secret ${sig}, the design's ${t.ck.sig}`;
	const p = decode(rig.cookie, [sig === 0 ? FORGER : SECRETS[sig]!]);
	const got = p.state === 'ok' ? p.entries : new Map();
	for (const [name, e] of Object.entries(t.ck.es)) {
		const have = got.get(name);
		if (!e.on) {
			if (have) return `the cookie holds ${name}, the design's has none`;
			continue;
		}
		if (!have) return `the cookie has no ${name}, the design's holds ${JSON.stringify(e)}`;
		if (have.variant !== e.v || have.revision !== e.r - 1 || have.week !== W0 + e.wk)
			return `the cookie's ${name} is ${JSON.stringify(have)}, the design's ${JSON.stringify(e)}`;
	}
	for (const name of got.keys())
		if (t.ck.es[name] === undefined) return `the cookie holds ${name}, a name the design has not`;
	return null;
}

function differs(rig: Rig, t: State, asked: boolean): string | null {
	for (const m of ['A', 'B'])
		if (rig.mods[m]!.status !== t.mods[m])
			return `module ${m} is ${rig.mods[m]!.status}, the design's ${t.mods[m]}`;
	if (rig.wt !== t.wt) return `B's wait on catalog() is ${rig.wt}, the design's ${t.wt}`;
	const got = rig.load?.state ?? 'idle';
	const settled = t.mlist.every((m) => t.mods[m] === 'done' || t.mods[m] === 'threw');
	const ok =
		t.ld === 'idle'
			? got === 'idle'
			: t.ld === 'loading'
				? got === 'pending' || (got === 'complete' && settled)
				: got === t.ld;
	if (!ok) return `the members load is ${got}, the design's ${t.ld}`;
	const c = cookie_differs(rig, t);
	if (c) return c;
	if (asked) {
		const o = rig.last!;
		const w = t.last;
		if (o.v !== w.v) return `the request decided ${o.n} ${o.v}, the design's ${w.v}`;
		if (o.used !== w.used)
			return `the stored entry ${o.used ? 'answered' : 'did not answer'}, the design's ${w.used}`;
		if (JSON.stringify(o.ext) !== JSON.stringify(w.ext))
			return `readEntry extracted ${JSON.stringify(o.ext)}, the design's ${JSON.stringify(w.ext)}`;
		if (o.pf !== w.pf || o.pd !== w.pf)
			return `decidePure gives ${o.pf} and the request ${o.pd}, the design's ${w.pf}`;
		if (o.ps !== w.ps) return `decidePureSource gives ${o.ps}, the design's ${w.ps}`;
	}
	return null;
}

async function walk(plan: Plan, path: number[], key: number): Promise<string | null> {
	const rig = new Rig();
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const first = plan.states[path[0]!]!;
		rig.start(first, key);
		const d0 = differs(rig, first, false);
		if (d0) return `at the start: ${d0}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			const step = step_of(s, t);
			await rig.step(step);
			const d = differs(rig, t, step.kind === 'request');
			if (d !== null) return `step ${i}, ${JSON.stringify(step)}: ${d}`;
		}
		return null;
	} finally {
		warn.mockRestore();
		if (rig.pending) await rig.pending.end();
		await vi.advanceTimersByTimeAsync(MEMBERS_BOUND_MS);
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const keys = [...plan.sizes.Keys!.matchAll(/\d+/g)].map((m) => Number(m[0]));
	if (keys.length !== 1)
		throw new Error('formal: the stored rig walks one browser key (a waiting request has its key)');
	const out: string[] = [];
	const t0 = process.hrtime.bigint();
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path, keys[0]!);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map(
					(x, i) =>
						`  ${i + 1}. ${JSON.stringify(step_of(plan.states[path[i]!]!, plan.states[x]!))}`
				);
			out.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const s = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${s} s\n`);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

/** Holds time for the walks: the members load's bound is the fake clock's. */
export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
}

export function rig_teardown(): void {
	vi.useRealTimers();
}
