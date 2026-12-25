/**
 * THE DECIDE RIG (internal/notes/FORMAL.md, "Rigs"): real chains of a real instance (the session's
 * pipeline, packages/flags/src/session.ts; its memo, its reads and notes; `persist` and `viewed`,
 * packages/flags/src/instance.ts; `og-a`, packages/flags/src/stored.ts; the floor,
 * packages/flags/src/model.ts) over `overrides()`, `carried()`, a held vendor and `stored()`, with
 * core's seam faked by packages/flags/src/testing-app.ts, driven along every step of the design
 * FlagDecide (internal/formal/designs/FlagDecide.tla), comparing each chain's memo, its reads and
 * what they returned, its vary notes, its vendor calls, what its persist wrote, its exposures and
 * every browser's `og-a` with the design's state after each step.
 *
 * The design's experiment is `lab.experiment('exp', { control, treat }, lanes [0, 1))` in a layer of
 * two lanes, with a schedule that ends at `END`; the world's other member is
 * `lab.experiment('other', lanes [1, 2))`, declared once the design loads it; its holdout is the
 * instance's, 50 %, once the design turns it on. The adapters are, in order, `overrides()` (its
 * gate refuses a URL that carries `blocked`), `carried()`, a vendor that handles `exp` (its calls
 * wait on gates the rig opens with the design's answer, or never; its timeout is `TIMEOUT`, fired by
 * the fake clock) and `stored()`. A world is an instance (a deploy); `og-a` is each browser's, kept
 * by the rig across chains. Visitor `k1` is an id in the member's lanes, held by the holdout and
 * split into the treatment; `k2` an id outside them, split into the treatment; nobody has no
 * `og-vid`. A chain is a test request made at its first read (its URL carries the design's
 * override, its hop the carried control; a chain started spent has its budget spent first), and
 * its answer is the request's persist and end (a view: a document; else its scope just ends).
 */
import { vi } from 'vitest';
import {
	carried,
	defineAdapter,
	defineFlags,
	overrides,
	stored,
	type Decision,
	type FlagEvent,
	type Query
} from '../src/index.ts';
import { instance_of } from '../src/instance.ts';
import { pct } from '../src/pure-core.ts';
import { decode } from '../src/stored.ts';
import type { ServerApp } from '@ogygia/core/plugin';
import { testRequest, type TestRequest } from '../src/testing.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'FlagDecide';

type Memo = { v: string; by: string };
type State = {
	started: number;
	phase: string;
	jar: Record<string, string>;
	hold: boolean;
	past: boolean;
	loaded: boolean;
	who: string;
	ovr: string;
	car: string;
	spent: boolean;
	call: string;
	timer: string;
	asks: number;
	kept: string;
	waiting: boolean;
	memo: Memo;
	reads: number;
	got: string;
	noted: number;
	valued: number;
	wrote: string;
	viewed: boolean;
	sent: number;
	sentv: string;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const END = Date.UTC(2027, 0, 1);
const TIMEOUT = 1000;
const SECRET = 'rig-secret';
const VARY = 'flag@rig:exp';

const flush = async () => {
	for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r));
};

/** A visitor's id: `k1` in lane 0, held at 50 %, split into the treatment; `k2` in lane 1, not
 *  held, split into the treatment. */
/** A mint rule no rig request without an `og-vid` meets: such a visitor gets none (a request with
 *  one carries the consent that keeps it). */
const NO_CONSENT = { days: 400, requires: { cookie: 'og-consent' } };

const ID: Record<string, string> = (() => {
	const find = (lane: number, held: boolean) => {
		for (let n = 0; ; n++) {
			const c = `visitor-w${n}`;
			if (Math.floor((pct(`\0llab~0:${c}`) * 2) / 10000) !== lane) continue;
			if (pct(`\0hrig~0:${c}`) < 5000 !== held) continue;
			if (pct(`exp~0:${c}`) < 5000) continue;
			return c;
		}
	};
	return { k1: find(0, true), k2: find(1, false), nobody: '' };
})();

type Layered = ReturnType<typeof defineFlags> & {
	layer(n: string, s: object): { experiment(n: string, s: object): object };
};

/** One world's instance: its experiment, and the vendor's calls. */
type World = { flags: Layered; exp: object };

type Call = { gate: PromiseWithResolvers<Record<string, string>>; done: boolean };

class Rig {
	readonly jar: Record<string, string | undefined> = {};
	readonly calls: Call[] = [];
	readonly worlds = new Map<string, World>();
	hold = false;
	past = false;
	loaded = false;
	started = 0;
	phase = 'idle';
	spent = false;
	who = 'none';
	t: TestRequest | null = null;
	world: World | null = null;
	reading: { done: boolean } | null = null;
	got = 'none';
	reads = 0;
	noted = 0;
	valued = 0;
	wrote = 'none';
	sent = 0;
	sentv = 'none';
	asks = 0;
	memo: Memo | null = null;
	/** Which outcome a vendor answer the design leaves unseen takes: each walk tries the next. */
	static turn = 0;

	world_of(): World {
		const key = `${this.hold}/${this.loaded}`;
		let w = this.worlds.get(key);
		if (w) return w;
		const vendor = defineAdapter({
			name: 'vendor',
			decide: {
				needs: 'none',
				timeout: TIMEOUT,
				handles: ['exp'],
				run: (queries: readonly Query[]) => {
					const gate = Promise.withResolvers<Record<string, string>>();
					if (queries.some((q) => q.name === 'exp')) {
						this.calls.push({ gate, done: false });
						this.asks++;
					}
					return gate.promise;
				}
			}
		});
		const flags = defineFlags({
			id: 'rig',
			budget: 3_600_000,
			...(this.hold ? { holdout: { pct: 50 } } : {}),
			adapters: [
				overrides({ allow: (e) => !e.url.searchParams.has('blocked'), cookie: false }),
				carried(),
				vendor,
				stored({ secret: SECRET })
			]
		} as never) as unknown as Layered;
		// (nobody: a visitor who gave no consent, so core mints no id)
		instance_of(flags).test_mint = NO_CONSENT;
		const lab = flags.layer('lab', { lanes: 2 });
		const exp = lab.experiment('exp', {
			variants: { control: 1, treat: 1 },
			schedule: { end: END },
			lanes: [0, 1]
		});
		if (this.loaded) lab.experiment('other', { variants: { control: 1, on: 1 }, lanes: [1, 2] });
		w = { flags, exp };
		this.worlds.set(key, w);
		return w;
	}

	app(): ServerApp<unknown> {
		return instance_of(this.world!.flags).app_or_null()!;
	}

	read(): void {
		const r = { done: false };
		this.reading = r;
		void this.world!.flags.decisions(this.t!.event, { m: this.world!.exp as never }).then((d) => {
			r.done = true;
			this.reads++;
			this.got = (d.m as Decision).variant;
		});
	}

	open_call(): Call | undefined {
		return this.calls.find((c) => !c.done);
	}

	async step(step: Step): Promise<void> {
		switch (step.kind) {
			case 'start':
				this.started++;
				this.phase = 'open';
				this.spent = step.spent;
				this.who = 'none';
				this.t = null;
				this.reading = null;
				this.got = 'none';
				this.reads = 0;
				this.noted = 0;
				this.valued = 0;
				this.wrote = 'none';
				this.sent = 0;
				this.sentv = 'none';
				this.asks = 0;
				this.memo = null;
				break;
			case 'change':
				this.phase = 'idle';
				if (step.what === 'hold') this.hold = true;
				else if (step.what === 'past') this.past = true;
				else if (step.what === 'loaded') this.loaded = true;
				else for (const w of Object.keys(this.jar)) this.jar[w] = undefined;
				break;
			case 'first': {
				this.who = step.w;
				this.world = this.world_of();
				const url = new URL('https://example.com/');
				if (step.o !== 'none') {
					url.searchParams.set('og-exp', `exp:${step.o === 'typo' ? 'typo' : 'treat'}`);
					if (step.o === 'blocked') url.searchParams.set('blocked', '1');
				}
				const og_a = this.jar[step.w];
				this.t = testRequest(this.world.flags, {
					url: url.href,
					...(ID[step.w] ? { browser: ID[step.w] } : {}),
					cookies: {
						...(ID[step.w] ? { 'og-consent': 'yes' } : {}),
						...(og_a === undefined ? {} : { 'og-a': og_a })
					},
					now: this.past ? END : END - 60_000,
					...(step.c === 'control' ? { hop: { [VARY]: 'control' } } : {})
				});
				const app = this.app();
				const vary = app.vary.bind(app);
				const request = this.t.event.request;
				app.vary = (req: Request, name: string, value?: string) => {
					if (req === request && name === VARY) {
						this.noted++;
						if (value !== undefined) this.valued++;
					}
					vary(req, name, value);
				};
				if (this.spent) {
					const s = instance_of(this.world.flags).session_of(this.t.event)!;
					s.budget.$go('running');
					s.spend();
				}
				this.read();
				await flush();
				vi.advanceTimersByTime(0);
				break;
			}
			case 'again':
				this.read();
				break;
			case 'vendor': {
				const call = this.open_call()!;
				call.done = true;
				if (step.a === 'throws') call.gate.reject(new Error('the vendor failed'));
				else call.gate.resolve(step.a === 'nothing' ? {} : { exp: step.a });
				break;
			}
			case 'hangs':
				this.open_call()!.done = true;
				break;
			case 'times-out':
				vi.advanceTimersByTime(TIMEOUT);
				break;
			case 'answer': {
				this.phase = 'answered';
				const t = this.t;
				if (!t) break;
				const line = t.answer()['og-a'];
				this.wrote = 'none';
				if (line !== undefined) {
					this.jar[this.who] = line;
					const p = decode(line, [SECRET]);
					this.wrote = (p.state === 'ok' && p.entries.get('exp')?.variant) || 'none';
				}
				this.memo = memo_of(this);
				if (step.view) {
					const events = await t.end();
					const mine = events.filter(
						(e): e is Extract<FlagEvent, { kind: 'exposure' }> =>
							e.kind === 'exposure' && e.flag === 'exp'
					);
					this.sent += mine.length;
					if (mine.length) this.sentv = mine.at(-1)!.variant;
				} else this.app().requestScope(t.event.request).close();
				this.phase = 'answered';
				break;
			}
		}
		await flush();
	}
}

function memo_of(rig: Rig): Memo | null {
	if (!rig.t || !rig.world) return null;
	const d = instance_of(rig.world.flags).session_if(rig.t.event.request)?.peek('exp');
	return d ? { v: d.variant, by: d.by } : null;
}

type Step =
	| { kind: 'start'; spent: boolean }
	| { kind: 'change'; what: string }
	| { kind: 'first'; w: string; o: string; c: string }
	| { kind: 'again' | 'hangs' | 'times-out' }
	| { kind: 'vendor'; a: string }
	| { kind: 'answer'; view: boolean };

const UNSEEN = ['typo', 'nothing', 'throws'];

function step_of(s: State, t: State, turn: number): Step {
	if (t.started === s.started + 1) return { kind: 'start', spent: t.spent };
	if ((s.call === 'out' || s.call === 'late') && t.call === 'ended') {
		if (s.call === 'out') {
			if (t.kept === 'control' || t.kept === 'treat' || t.kept === 'typo')
				return { kind: 'vendor', a: t.kept };
			if (t.waiting) return { kind: 'vendor', a: 'throws' };
			return { kind: 'vendor', a: UNSEEN[turn % 3]! };
		}
		if (t.kept !== s.kept) return { kind: 'vendor', a: t.kept };
		return { kind: 'vendor', a: ['control', 'treat', ...UNSEEN][turn % 5]! };
	}
	if (t.call === 'hung' && s.call !== 'hung') return { kind: 'hangs' };
	if (s.timer === 'set' && t.timer === 'fired') return { kind: 'times-out' };
	if (t.hold !== s.hold) return { kind: 'change', what: 'hold' };
	if (t.past !== s.past) return { kind: 'change', what: 'past' };
	if (t.loaded !== s.loaded) return { kind: 'change', what: 'loaded' };
	if (t.phase === 'idle') return { kind: 'change', what: 'dropped' };
	if (s.phase === 'open' && t.phase === 'answered') return { kind: 'answer', view: t.viewed };
	if (s.reads === 0 && !s.waiting && t.who !== 'none' && s.who === 'none')
		return { kind: 'first', w: t.who, o: t.ovr, c: t.car };
	if (t.reads === s.reads + 1 && s.reads > 0) return { kind: 'again' };
	throw new Error(`formal: no step of the rig's from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

function differs(rig: Rig, t: State): string | null {
	if (rig.started !== t.started) return `${rig.started} chains, the design's ${t.started}`;
	for (const w of Object.keys(t.jar)) {
		const raw = rig.jar[w];
		const p = raw === undefined ? null : decode(raw, [SECRET]);
		const got = (p?.state === 'ok' && p.entries.get('exp')?.variant) || 'none';
		if (got !== t.jar[w]) return `${w}'s og-a holds exp ${got}, the design's ${t.jar[w]}`;
	}
	if (t.phase === 'idle') return null;
	if (rig.phase !== t.phase) return `the chain is ${rig.phase}, the design's ${t.phase}`;
	const waiting = rig.reading !== null && !rig.reading.done;
	if (waiting !== t.waiting)
		return `the read is ${waiting ? '' : 'not '}waiting, the design's ${t.waiting}`;
	if (rig.reads !== t.reads) return `${rig.reads} reads, the design's ${t.reads}`;
	if (t.reads > 0 && !t.waiting && rig.got !== t.got)
		return `the last read got ${rig.got}, the design's ${t.got}`;
	const memo = t.phase === 'answered' ? rig.memo : memo_of(rig);
	const want = t.memo.by === 'none' ? null : t.memo;
	if (JSON.stringify(memo) !== JSON.stringify(want))
		return `the memo is ${JSON.stringify(memo)}, the design's ${JSON.stringify(want)}`;
	const kept = memo?.by === 'adapter' ? memo.v : 'none';
	if (kept !== t.kept) return `the vendor's answer kept is ${kept}, the design's ${t.kept}`;
	if (rig.asks !== t.asks) return `the vendor was asked ${rig.asks} times, the design's ${t.asks}`;
	const out = rig.open_call() !== undefined && rig.asks > 0;
	const want_out = t.call === 'out' || t.call === 'late';
	if (out !== want_out && t.call !== 'hung')
		return `a vendor call is ${out ? '' : 'not '}out, the design's ${t.call}`;
	if (rig.noted !== t.noted)
		return `the vary was noted ${rig.noted} times, the design's ${t.noted}`;
	if (rig.valued !== t.valued)
		return `the vary was noted with its value ${rig.valued} times, the design's ${t.valued}`;
	if (rig.wrote !== t.wrote) return `the persist wrote ${rig.wrote}, the design's ${t.wrote}`;
	if (rig.sent !== t.sent) return `${rig.sent} exposures, the design's ${t.sent}`;
	if (t.sent > 0 && rig.sentv !== t.sentv)
		return `the exposure is of ${rig.sentv}, the design's ${t.sentv}`;
	return null;
}

async function walk(plan: Plan, path: number[], turn: number): Promise<string | null> {
	const rig = new Rig();
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const d0 = differs(rig, plan.states[path[0]!]!);
		if (d0) return `at the start: ${d0}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			const step = step_of(s, t, turn + i);
			await rig.step(step);
			const d = differs(rig, t);
			if (d !== null) {
				const moved = Object.keys(t).filter(
					(k) => JSON.stringify(s[k as keyof State]) !== JSON.stringify(t[k as keyof State])
				);
				return `step ${i}, ${JSON.stringify(step)} (the design moved ${moved.map((k) => `${k} to ${JSON.stringify(t[k as keyof State])}`).join(', ')}): ${d}`;
			}
		}
		return null;
	} finally {
		warn.mockRestore();
		if (rig.t && rig.phase === 'open') rig.app().requestScope(rig.t.event.request).close();
		for (const c of rig.calls) if (!c.done) c.gate.resolve({});
		await flush();
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = process.hrtime.bigint();
	try {
		for (const [n, path] of plan.walks.entries()) {
			const d = await walk(plan, path, n);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map(
					(x, i) =>
						`  ${i + 1}. ${JSON.stringify(step_of(plan.states[path[i]!]!, plan.states[x]!, n + i + 1))}`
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

/** Holds time for the walks: the vendor's timeout is the fake clock's. */
export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
}

export function rig_teardown(): void {
	vi.useRealTimers();
}
