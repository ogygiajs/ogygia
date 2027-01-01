/**
 * THE BATCH RIG (internal/notes/FORMAL.md, "Rigs"): a real session (packages/flags/src/session.ts,
 * its batch machine per non-local adapter, its budget and its end) driven along every step of the
 * design BatchAsk (internal/formal/designs/BatchAsk.tla), comparing each read's state, batch and answer,
 * the calls the adapter got, the contexts resolved and what was decided after the end with the
 * design's state after each step.
 *
 * Each walk defines a fresh instance with a remote adapter that handles the `h` names (its calls
 * wait on gates the rig opens with the design's answer or failure), a local adapter that handles
 * the `l` names, and nothing for the `u` names. Read i of the design's flag n reads member `n<i>`,
 * so every read is its own query (the memo joins reads of one name; the design has none). A tick
 * is the session's scheduled move, run by advancing the fake clock by 0; the budget's timer is
 * fired by calling the session's own `spend` (the tick is due first on the clock, and the design
 * lets the budget fire while a batch collects); the end is the request's end.
 */
import { vi } from 'vitest';
import {
	defineAdapter,
	defineFlags,
	type Decision,
	type Member,
	type Query
} from '../src/index.ts';
import { instance_of } from '../src/instance.ts';
import { Session } from '../src/session.ts';
import { testRequest, type TestRequest } from '../src/testing.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'BatchAsk';

type ReadState = { st: string; n: string; b: number; asked: boolean; by: string };
type State = {
	rd: ReadState[];
	bt: string;
	cur: number;
	out: number;
	calls: number[];
	budget: string;
	ended: boolean;
	ctx: number;
	spentcall: boolean;
	late: boolean;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const flush = async () => {
	for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r));
};

/** One read of the rig's. */
type Read = {
	n: string;
	name: string;
	done: boolean;
	decision: Decision | null;
	after_end: boolean;
};

class Rig {
	readonly reads: Read[] = [];
	readonly calls: {
		names: string[];
		spent: boolean;
		gate: PromiseWithResolvers<Record<string, string>>;
	}[] = [];
	readonly warns: unknown[][] = [];
	ctx = 0;
	ended = false;
	decided_at_end = -1;
	t!: TestRequest;
	flags!: ReturnType<typeof defineFlags>;
	members = new Map<string, Member<string>>();

	start(max: number): void {
		const vendor = defineAdapter({
			name: 'vendor',
			decide: {
				needs: 'none',
				timeout: 3_600_000,
				handles: { prefix: 'h' },
				run: (queries: readonly Query[]) => {
					const gate = Promise.withResolvers<Record<string, string>>();
					this.calls.push({
						names: queries.map((q) => q.name),
						spent: this.session()?.budget.$kind === 'spent',
						gate
					});
					return gate.promise;
				}
			}
		});
		const local = defineAdapter({
			name: 'local',
			decide: {
				local: true,
				needs: 'none',
				handles: { prefix: 'l' },
				run: (queries: readonly Query[]) => Object.fromEntries(queries.map((q) => [q.name, 'on']))
			}
		});
		this.flags = defineFlags({ id: 'rig', adapters: [vendor, local] }) as unknown as ReturnType<
			typeof defineFlags
		>;
		for (let i = 1; i <= max; i++)
			for (const n of ['h', 'l', 'u']) this.members.set(`${n}${i}`, this.flags.flag(`${n}${i}`));
		this.t = testRequest(this.flags, { browser: 'browser-1' });
	}

	session(): Session | undefined {
		return this.flags ? instance_of(this.flags).session_if(this.t.event.request) : undefined;
	}

	read(i: number, n: string): void {
		const name = `${n}${i + 1}`;
		const r: Read = { n, name, done: false, decision: null, after_end: false };
		this.reads[i] = r;
		void this.flags.decisions(this.t.event, { m: this.members.get(name)! }).then((d) => {
			r.done = true;
			r.after_end = this.ended;
			r.decision = d.m as Decision;
		});
	}

	/** The batch `name`'s query waits in: the one whose call is out, or the one collecting. */
	batch_of(name: string): string {
		for (const lane of this.session()?.lanes.values() ?? []) {
			if (lane.asking?.asks.some((x) => x.q.name === name)) return 'asking';
			if (lane.open?.asks.some((x) => x.q.name === name)) return 'open';
		}
		return 'none';
	}

	async end(): Promise<void> {
		this.ended = true;
		this.decided_at_end = this.session()?.decided.size ?? 0;
		await this.t.end();
	}

	land(o: string): void {
		const call = this.calls.find((c) => !(c as { settled?: boolean }).settled)!;
		(call as { settled?: boolean }).settled = true;
		if (o === 'answer') call.gate.resolve(Object.fromEntries(call.names.map((n) => [n, 'on'])));
		else call.gate.reject(new Error('the vendor failed'));
	}
}

type Step =
	| { kind: 'read'; i: number; n: string }
	| { kind: 'end' }
	| { kind: 'tick' }
	| { kind: 'land'; o: string }
	| { kind: 'spends' };

function step_of(s: State, t: State): Step {
	if (t.ended && !s.ended) return { kind: 'end' };
	for (let i = 0; i < t.rd.length; i++)
		if (s.rd[i]!.st === 'idle' && t.rd[i]!.st !== 'idle') return { kind: 'read', i, n: t.rd[i]!.n };
	if (s.budget === 'running' && t.budget === 'spent') return { kind: 'spends' };
	if (s.out !== 0 && t.out === 0) {
		const answered = t.rd.some(
			(r, i) => s.rd[i]!.st === 'waiting' && r.st === 'answered' && r.by === 'adapter'
		);
		return { kind: 'land', o: answered || (t.late && !s.late) ? 'answer' : 'fail' };
	}
	return { kind: 'tick' };
}

/** The design's `by` for a code decision. */
function by_of(d: Decision): string {
	if (d.by === 'adapter') return d.adapter === 'local' ? 'local' : 'adapter';
	return 'floor';
}

function differs(rig: Rig, t: State): string | null {
	const others = rig.warns.filter(
		(w) => !/flags_budget_spent|flags_adapter_failed/.test(String(w[0]))
	);
	if (others.length) return `the session said ${String(others[0]![0])}`;
	for (let i = 0; i < t.rd.length; i++) {
		const want = t.rd[i]!;
		const r = rig.reads[i];
		if (want.st === 'idle') {
			if (r) return `read ${i + 1} ran, the design has it idle`;
			continue;
		}
		if (!r) return `read ${i + 1} did not run`;
		let st = 'waiting';
		if (r.done) st = r.after_end ? 'stale' : 'answered';
		if (st !== want.st) return `read ${i + 1} is ${st}, the design's ${want.st}`;
		if (st === 'answered' && by_of(r.decision!) !== want.by)
			return `read ${i + 1} was answered by ${by_of(r.decision!)}, the design's ${want.by}`;
		if (st === 'waiting' && want.n === 'h') {
			const where = rig.batch_of(r.name);
			const want_where = t.out !== 0 && want.b === t.out ? 'asking' : 'open';
			if (where !== want_where)
				return `read ${i + 1} waits in the ${where} batch, the design's ${want_where}`;
		}
		const asked = rig.calls.some((c) => c.names.includes(r.name));
		if (asked !== want.asked)
			return `read ${i + 1} was ${asked ? '' : 'not '}in a call, the design's ${want.asked}`;
	}
	const calls = t.calls.reduce((a, b) => a + b, 0);
	if (rig.calls.length !== calls)
		return `the adapter was called ${rig.calls.length} times, the design ${calls}`;
	const spentcall = rig.calls.some((c) => c.spent);
	if (spentcall !== t.spentcall)
		return `a call after the budget was spent: ${spentcall}, the design's ${t.spentcall}`;
	if (rig.ctx !== t.ctx)
		return `${rig.ctx} contexts resolved for an unhandled flag, the design ${t.ctx}`;
	const late = rig.ended && (rig.session()?.decided.size ?? 0) > rig.decided_at_end;
	if (late !== t.late) return `decided after the end: ${late}, the design's ${t.late}`;
	const s = rig.session();
	if (s) {
		const budget = s.budget.$kind;
		if (budget !== t.budget) return `the budget is ${budget}, the design's ${t.budget}`;
	} else if (t.budget !== 'unset') return `no session, the design's budget ${t.budget}`;
	return null;
}

async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const rig = new Rig();
	const warn = vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
		rig.warns.push(a);
	});
	const ctx = vi.spyOn(Session.prototype, 'context');
	try {
		rig.start(Number(plan.sizes.MaxReads));
		const first = plan.states[path[0]!]!;
		const at_start = differs(rig, first);
		if (at_start) return `at the start: ${at_start}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			const step = step_of(s, t);
			const before = ctx.mock.calls.length;
			switch (step.kind) {
				case 'read':
					rig.read(step.i, step.n);
					break;
				case 'end':
					await rig.end();
					break;
				case 'tick':
					vi.advanceTimersByTime(0);
					break;
				case 'land':
					rig.land(step.o);
					break;
				case 'spends':
					rig.session()!.spend();
					break;
			}
			await flush();
			if (step.kind === 'read' && step.n === 'u') rig.ctx += ctx.mock.calls.length - before;
			const d = differs(rig, t);
			if (d !== null) return `step ${i}, ${JSON.stringify(step)}: ${d}`;
		}
		return null;
	} finally {
		warn.mockRestore();
		ctx.mockRestore();
		if (!rig.ended) await rig.t?.end();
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

/** Holds time for the walks. */
export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
}

export function rig_teardown(): void {
	vi.useRealTimers();
}
