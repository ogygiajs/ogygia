/**
 * THE FLAG RIG (internal/notes/FORMAL.md, "Rigs"): the real `flag()` and `prime_flags`
 * (packages/flags/src/index.ts, with the source's health in source-health.ts) driven along every
 * step of the design FlagDecide (internal/formal/designs/FlagDecide.tla), comparing what each read
 * answers, what each prime holds, what the request marks, records, sends and gates, and what the
 * server says, with the design's state after each step.
 *
 * Each walk starts from a fresh copy of the flags module (its source's streak and its said-once
 * messages are the process's), with one flag weighted over `control` and `treat`, a source, an
 * override gate and an exposure sink of the rig's own (`batch: { max: 1 }`, so each exposure goes
 * out at once). A request is primed as the plugin primes it, with no visitor. Its source call
 * waits on a gate the rig opens with the design's answer, rejects with an error of its own, or never
 * settles. A read builds its context from the design's choice: a visitor whose id hashes into the
 * design's bucket (or none), `?og-exp` in its URL, a gate that refuses it, a carried claim. The
 * deadline passes when the rig moves the fake clock by it.
 */
import { vi } from 'vitest';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { fnv1a32 } from '@ogygia/core/plugin/utils';
import server from '../src/server.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'FlagDecide';
const FLAG = 'rig-flag';
/** How long a request waits for its source (index.ts `SOURCE_DEADLINE_MS`, the docs' "at most 1
 *  second"). */
const DEADLINE_MS = 1_000;
const CLAIMS = Symbol.for('ogygia.claims');
const RESOLVED = Symbol.for('ogygia.flags.resolved');

type State = {
	started: number;
	phase: string;
	who: string;
	ovr: string;
	car: string;
	map: string;
	call: string;
	timer: string;
	second: string;
	asks: number;
	open: boolean;
	memo: string;
	reads: number;
	got: string;
	sent: number;
	sentv: string;
	marks: number;
	recorded: string;
	gates: number;
	said: Array<[number, string]>;
	unprimed: number;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

type Flags = typeof import('../src/index.ts');
type ReadCtx = {
	request: Request;
	url: URL;
	visitor?: { sub: string };
	qa: boolean;
};

const { app } = startPlugin(server, { name: '@ogygia/flags' });

/** An id whose bucket for the flag is `variant`: the docs' hash of `name:id` into 10,000 buckets,
 *  the first half the control's (the flag's weights are one to one). */
function id_in(variant: string): string {
	for (let i = 0; ; i++) {
		const id = `rig-${i}`;
		const bucket = fnv1a32(`${FLAG}:${id}`) % 10000;
		if ((bucket < 5000 ? 'control' : 'treat') === variant) return id;
	}
}
const IDS: Readonly<Record<string, string>> = { vc: id_in('control'), vt: id_in('treat') };

const flush = async () => {
	for (let i = 0; i < 6; i++) await new Promise<void>((r) => setImmediate(r));
};

/** One request of the rig's. */
class Req {
	readonly request = new Request('http://x/p');
	readonly url = new URL(this.request.url);
	asks = 0;
	gate: PromiseWithResolvers<Record<string, string>> | null = null;
	readonly error: Error;
	readonly n: number;
	primed: 'none' | 'pending' | 'done' = 'none';
	second: 'none' | 'pending' | 'done' = 'none';
	got = 'none';
	marks = 0;
	gates = 0;
	sent: string[] = [];
	ctx: ReadCtx | null = null;
	constructor(n: number) {
		this.n = n;
		this.error = new Error(`source of request ${n} threw`);
	}
}

class Rig {
	readonly reqs: Req[] = [];
	readonly warns: unknown[][] = [];
	readonly events: Array<{ variant: string }> = [];
	readonly said: Array<[number, string]> = [];
	flags!: Flags;
	read!: (c: ReadCtx) => string;

	get now(): Req {
		return this.reqs.at(-1)!;
	}

	async start(): Promise<void> {
		vi.resetModules();
		this.flags = await import('../src/index.ts');
		(await import('../src/app.ts')).set_flags_app(app);
		const f = this.flags.flag(FLAG, { control: 1, treat: 1 });
		this.read = (c) => f(c as never);
		this.flags.decide({
			source: (_queries, c) => {
				const req = this.reqs.find((r) => r.request === c.request)!;
				req.asks++;
				req.gate = Promise.withResolvers();
				return req.gate.promise;
			},
			overrides: (c) => {
				const req = this.reqs.find((r) => r.request === c.request)!;
				req.gates++;
				return (c as ReadCtx).qa;
			},
			exposure: (events) => {
				for (const e of events) this.events.push(e);
			},
			batch: { max: 1 }
		});
	}

	starts(): void {
		this.reqs.push(new Req(this.reqs.length + 1));
	}

	primes(second: boolean): void {
		const req = this.now;
		const c = { request: req.request, url: req.url };
		if (second) req.second = 'pending';
		else req.primed = 'pending';
		void this.flags.prime_flags(c).then(() => {
			if (second) req.second = 'done';
			else req.primed = 'done';
		});
	}

	reads(who: string, ovr: string, car: string): void {
		const req = this.now;
		if (req.ctx === null) {
			const url =
				ovr === 'none'
					? req.url
					: new URL(`${req.url.href}?og-exp=${FLAG}:${ovr === 'typo' ? 'bold' : 'treat'}`);
			req.ctx = {
				request: req.request,
				url,
				...(who === 'nobody' ? {} : { visitor: { sub: IDS[who]! } }),
				qa: ovr !== 'blocked'
			};
			if (car === 'control')
				(req.request as unknown as Record<symbol, unknown>)[CLAIMS] = {
					experiments: { [FLAG]: 'control' }
				};
		}
		req.got = this.read(req.ctx);
	}

	answers(a: string): void {
		const gate = this.now.gate!;
		if (a === 'throws') gate.reject(this.now.error);
		else gate.resolve({ [FLAG]: a === 'typo' ? 'bold' : a });
	}

	fires(): void {
		vi.advanceTimersByTime(DEADLINE_MS);
	}
}

type Step =
	| { kind: 'starts' }
	| { kind: 'primes' }
	| { kind: 'primes again' }
	| { kind: 'reads'; who: string; ovr: string; car: string }
	| { kind: 'answers'; a: string }
	| { kind: 'hangs' }
	| { kind: 'fires' }
	| { kind: 'returns' };

const late_answer = (map: string) => (map === 'empty' ? 'typo' : map);

function step_of(s: State, t: State): Step {
	if (t.started > s.started) return { kind: 'starts' };
	if (t.reads > s.reads) return { kind: 'reads', who: t.who, ovr: t.ovr, car: t.car };
	if (s.second === 'none' && t.second !== 'none') return { kind: 'primes again' };
	if (s.phase === 'new' && t.phase === 'priming') return { kind: 'primes' };
	if (s.timer === 'set' && t.timer === 'fired') return { kind: 'fires' };
	if (s.call === 'out' && t.call === 'ended') {
		if (t.map === 'empty' || t.map === 'priming') {
			const threw = t.said.length > s.said.length || t.open;
			return { kind: 'answers', a: threw ? 'throws' : 'typo' };
		}
		return { kind: 'answers', a: t.map };
	}
	if (s.call === 'late' && t.call === 'ended')
		return { kind: 'answers', a: t.map !== s.map ? late_answer(t.map) : 'treat' };
	if (t.call === 'hung' && s.call !== 'hung') return { kind: 'hangs' };
	return { kind: 'returns' };
}

const describe_step = (step: Step): string => JSON.stringify(step);

function prime_now(req: Req): string {
	const p = (req.request as unknown as Record<symbol, unknown>)[RESOLVED] as
		| { kind: 'priming' }
		| { kind: 'resolved'; map: Record<string, { variant: string }> }
		| undefined;
	if (p === undefined) return 'unset';
	if (p.kind === 'priming') return 'priming';
	return p.map[FLAG]?.variant ?? 'empty';
}

/** The failures said since `from`, by request and kind: a deadline is the current request's. */
const said_since = (rig: Rig, from: number): Array<[number, string]> =>
	rig.warns
		.slice(from)
		.filter((a) => String(a[0]).includes('flags_source_failed'))
		.map((a): [number, string] => {
			const e = a[1];
			if (e instanceof DOMException && e.name === 'TimeoutError')
				return [rig.reqs.length, 'timeout'];
			const r = rig.reqs.find((q) => q.error === e);
			return r ? [r.n, 'threw'] : [0, `other: ${String(e)}`];
		});

/** What differs between the code and the design in state `t`, or null. */
function differs(rig: Rig, t: State): string | null {
	const said = rig.said;
	if (JSON.stringify(said) !== JSON.stringify(t.said))
		return `flags_source_failed was said ${JSON.stringify(said)}, the design ${JSON.stringify(t.said)}`;
	const unprimed = rig.warns.filter((a) => String(a[0]).includes('flags_source_unprimed')).length;
	if (unprimed !== t.unprimed)
		return `flags_source_unprimed was said ${unprimed} times, the design ${t.unprimed}`;
	const others = rig.warns.filter((a) => !/flags_source_(failed|unprimed)/.test(String(a[0])));
	if (others.length > 0) return `the server said ${String(others[0]![0])}`;
	if (t.started === 0) return rig.reqs.length === 0 ? null : 'a request started the design has not';
	const req = rig.now;
	if (req.asks !== t.asks) return `the source was asked ${req.asks} times, the design ${t.asks}`;
	const primed = t.phase === 'primed' ? 'done' : t.phase === 'priming' ? 'pending' : 'none';
	if (req.primed !== primed) return `the plugin's prime is ${req.primed}, the design's ${primed}`;
	if (!(t.second === 'waiting' && t.map !== 'priming')) {
		const second = t.second === 'returned' ? 'done' : t.second === 'waiting' ? 'pending' : 'none';
		if (req.second !== second) return `the second prime is ${req.second}, the design's ${second}`;
	}
	const map = prime_now(req);
	const want_map = t.map === 'typo' ? 'bold' : t.map;
	if (map !== want_map) return `the request keeps ${map} of the source, the design ${want_map}`;
	if (req.got !== t.got) return `the last read answered ${req.got}, the design ${t.got}`;
	const marks = req.marks;
	if (marks !== t.marks)
		return `the request was marked per visitor ${marks} times, the design ${t.marks}`;
	const recorded = app.facts(req.request).assignments[FLAG] ?? 'none';
	if (recorded !== t.recorded) return `the request records ${recorded}, the design ${t.recorded}`;
	if (req.sent.length !== t.sent)
		return `the request sent ${req.sent.length} exposures, the design ${t.sent}`;
	if (t.sent > 0 && req.sent.at(-1) !== t.sentv)
		return `the request's exposure says ${req.sent.at(-1)}, the design ${t.sentv}`;
	if (req.gates !== t.gates)
		return `the override gate ran ${req.gates} times, the design ${t.gates}`;
	return null;
}

/** Walks `path` of `plan` from a fresh flags module; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const rig = new Rig();
	await rig.start();
	const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		rig.warns.push(a);
	});
	const marks = vi.spyOn(app, 'perVisitor').mockImplementation((request, reason) => {
		const req = rig.reqs.find((r) => r.request === request);
		if (req && reason === `flag:${FLAG}`) req.marks++;
	});
	try {
		const first = plan.states[path[0]!]!;
		const at_start = differs(rig, first);
		if (at_start) return `at the start: ${at_start}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			const step = step_of(s, t);
			const seen = rig.events.length;
			const heard = rig.warns.length;
			switch (step.kind) {
				case 'starts':
					rig.starts();
					break;
				case 'primes':
					rig.primes(false);
					break;
				case 'primes again':
					rig.primes(true);
					break;
				case 'reads':
					rig.reads(step.who, step.ovr, step.car);
					break;
				case 'answers':
					rig.answers(step.a);
					break;
				case 'fires':
					rig.fires();
					break;
				case 'hangs':
				case 'returns':
					break;
			}
			await flush();
			for (const e of rig.events.slice(seen)) rig.now.sent.push(e.variant);
			rig.said.push(...said_since(rig, heard));
			const d = differs(rig, t);
			if (d !== null) return `step ${i}, ${describe_step(step)}: ${d}`;
		}
		return null;
	} finally {
		warn.mockRestore();
		marks.mockRestore();
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = process.hrtime.bigint();
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map(
					(x, i) => `  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[x]!))}`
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

/** Holds time for the walks. */
export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
}

export function rig_teardown(): void {
	vi.useRealTimers();
}
