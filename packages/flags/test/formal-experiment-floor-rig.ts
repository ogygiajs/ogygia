/**
 * THE FLOOR RIG (internal/notes/FORMAL.md, "Rigs"): a real instance's experiment, its floor
 * (packages/flags/src/model.ts, reached through a real session's pipeline), `decidePure`
 * (packages/flags/src/pure.ts), the layer's lanes and `checkSplit` (packages/flags/src/testing.ts),
 * driven along every step of the design ExperimentFloor (internal/formal/designs/ExperimentFloor.tla),
 * comparing every key's decision, the pure form's, whose key a request is bucketed on, each key's
 * lanes, whether the member is pure and what was said, with the design's state after each step.
 *
 * The design's experiment A is `lab.experiment('a', …)` in a layer `lab` of two lanes, holding
 * lane 0, beside `lab.experiment('b', …)` in lane 1, under an instance holdout. Its program is the
 * design's: weights in quarters, a traffic of 50 or 100, a holdout of 0 or 50 at revision 0 or 1, a
 * schedule that ends at `END`; the design's clock 0 is a second before `END`, 1 is `END`. Each of
 * the design's keys (its split quarter, traffic half, holdout half under revision 0 and its lane) is
 * a real id found by hashing (`id_of`), so the code's own salts put it where the design does; the
 * key that names nobody is `''`. A step declares the instance again from the step's input (the new
 * weights, traffic or holdout, the clock) and says what `checkSplit` says against the catalog
 * before it; a declaration into A's lane declares `c` over both lanes on the instance as it is.
 *
 * The code's decisions are a function of the declaration and the clock, so they are taken once per
 * declaration (`observe`, cached by it): every key decided by a request whose visitor and browser
 * are that key, `decidePure` for every key, and requests of a person and a browser id told apart
 * (every person with no browser and two browsers, every browser with no person and one person).
 */
import { vi } from 'vitest';
import { defineFlags, type Decision } from '../src/index.ts';
import { decl_of } from '../src/instance.ts';
import { pct } from '../src/pure-core.ts';
import { decidePure } from '../src/pure.ts';
import { checkSplit, testRequest, type CatalogSnapshot } from '../src/testing.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'ExperimentFloor';

type Weights = { control: number; t1: number; t2: number };
type Prog = { w: Weights; tr: number; hp: number; hr: number; lb: string };
type Maps = {
	fl: Record<string, { arm: string; by: string }>;
	pu: Record<string, string>;
	by: string;
	ina: Record<string, boolean>;
	inb: Record<string, boolean>;
	pure: boolean;
};
type Last = { kind: string; said?: boolean };
type State = { id: string; rule: string; prog: Prog; now: number; maps: Maps; last: Last };
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

/** The schedule's end: the design's tick 1. */
const END = Date.UTC(2027, 0, 1);
const INSTANCE = 'rig';
const LAYER = 'lab';

/** A design key's coordinates, from its TLA+ record as the checker prints it. */
type Key = { id: boolean; s: number; t: number; h: number; l: number };
function key_of(text: string): Key {
	const n = (f: string) => Number(new RegExp(`${f} \\|-> (\\d+)`).exec(text)![1]);
	return { id: text.includes('id |-> TRUE'), s: n('s'), t: n('t'), h: n('h'), l: n('l') };
}

const IDS = new Map<string, string>();
/** The real id the code's salts put at design key `text`: its split quarter, traffic half, holdout
 *  half (held at revision 0 when 0, at revision 1 when 1) and lane. */
function id_of(text: string): string {
	let id = IDS.get(text);
	if (id !== undefined) return id;
	const k = key_of(text);
	if (!k.id) id = '';
	else
		for (let n = 0; ; n++) {
			const c = `v${n}`;
			if (Math.floor(pct(`a~0:${c}`) / 2500) !== k.s) continue;
			if (Math.floor(pct(`\0ta~0:${c}`) / 5000) !== k.t) continue;
			if (pct(`\0h${INSTANCE}~0:${c}`) < 5000 !== (k.h === 0)) continue;
			if (pct(`\0h${INSTANCE}~1:${c}`) < 5000 !== (k.h === 1)) continue;
			if (Math.floor((pct(`\0l${LAYER}~0:${c}`) * 2) / 10000) !== k.l) continue;
			id = c;
			break;
		}
	IDS.set(text, id);
	return id;
}

/** The code's declaration: what the steps so far gave it. */
type Params = {
	id: string;
	w: Weights;
	tr: number;
	hp: number;
	hr: number;
	tick: number;
	overlap: boolean;
};

type Layered = ReturnType<typeof defineFlags> & {
	layer(n: string, s: object): { experiment(n: string, s: object): object };
};
type Built = { flags: Layered; a: object; c_threw: boolean };

function build(p: Params): Built {
	const flags = defineFlags({
		id: INSTANCE,
		holdout: { pct: p.hp * 50, revision: p.hr }
	} as never) as unknown as Layered;
	const identity = p.id === 'user' ? 'user' : 'browser';
	const lab = flags.layer(LAYER, { lanes: 2, identity });
	const a = lab.experiment('a', {
		variants: { control: p.w.control, t1: p.w.t1, t2: p.w.t2 },
		traffic: p.tr * 50,
		schedule: { end: END },
		lanes: [0, 1]
	});
	lab.experiment('b', { variants: { control: 1, on: 1 }, lanes: [1, 2] });
	let c_threw = false;
	if (p.overlap)
		try {
			lab.experiment('c', { variants: { control: 1, on: 1 }, lanes: [0, 2] });
		} catch (e) {
			if (!String((e as { code?: string }).code ?? e).includes('flags_layer_overlap')) throw e;
			c_threw = true;
		}
	return { flags, a, c_threw };
}

/** What the code decides under one declaration. */
type Obs = {
	built: Built;
	pure: boolean;
	fl: Map<string, { arm: string; by: string }>;
	pu: Map<string, string>;
	ina: Map<string, boolean>;
	inb: Map<string, boolean>;
	asked: Map<string, string>;
};

const OBS = new Map<string, Obs>();

/** A request of person `s` (none: `''`) with browser id `v` (none: `''`): A's decision. */
async function ask(b: Built, s: string, v: string, now: number): Promise<Decision> {
	const t = testRequest(b.flags, {
		visitor: s === '' ? null : { sub: s },
		browser: v,
		now
	});
	const d = (await b.flags.decisions(t.event, { m: b.a as never })).m as Decision;
	await t.end();
	return d;
}

async function observe(
	p: Params,
	keys: readonly string[],
	s_sample: readonly string[],
	v_sample: readonly string[]
): Promise<Obs> {
	const at = JSON.stringify(p);
	const had = OBS.get(at);
	if (had) return had;
	const built = build(p);
	const d = decl_of(built.a);
	const now = p.tick === 0 ? END - 1000 : END;
	const fl = new Map<string, { arm: string; by: string }>();
	const pu = new Map<string, string>();
	const ina = new Map<string, boolean>();
	const inb = new Map<string, boolean>();
	const asked = new Map<string, string>();
	const ranges = d.layer!.decl.ranges;
	for (const k of keys) {
		const id = id_of(k);
		const r = await ask(built, id, id, now);
		fl.set(k, { arm: r.variant, by: r.by });
		pu.set(k, decidePure(d.program!, id, now));
		const lane = id === '' ? -1 : Math.floor((pct(`\0l${LAYER}~0:${id}`) * 2) / 10000);
		const of = ranges.find((x) => lane >= x.from && lane < x.to);
		ina.set(k, of?.name === 'a');
		inb.set(
			k,
			ranges.some((x) => x.name !== 'a' && lane >= x.from && lane < x.to)
		);
	}
	for (const s of keys)
		for (const v of v_sample)
			asked.set(`${s}#${v}`, (await ask(built, id_of(s), id_of(v), now)).variant);
	for (const v of keys)
		for (const s of s_sample)
			if (!asked.has(`${s}#${v}`))
				asked.set(`${s}#${v}`, (await ask(built, id_of(s), id_of(v), now)).variant);
	const o: Obs = { built, pure: d.pure, fl, pu, ina, inb, asked };
	OBS.set(at, o);
	return o;
}

/** The design's arm for a request of person `s` with browser id `v` (its `Asked`). */
function design_asked(t: State, s: string, v: string): string {
	const k = t.maps.by === 'person' ? s : t.maps.by === 'browser' ? v : key_of(s).id ? s : v;
	return t.maps.fl[k]!.arm;
}

function differs(o: Obs, t: State, said: boolean | null): string | null {
	if (o.pure !== t.maps.pure)
		return `the member is ${o.pure ? '' : 'not '}pure, the design's ${t.maps.pure}`;
	for (const [k, want] of Object.entries(t.maps.fl)) {
		const got = o.fl.get(k)!;
		if (got.arm !== want.arm || got.by !== want.by)
			return `key ${k} (${JSON.stringify(id_of(k))}) is ${got.arm} by ${got.by}, the design's ${want.arm} by ${want.by}`;
		if (o.pu.get(k) !== t.maps.pu[k])
			return `decidePure gives key ${k} ${o.pu.get(k)}, the design's ${t.maps.pu[k]}`;
		// Nobody has no lane: the floor answers `no-identity` before it would draw one.
		if (!key_of(k).id) continue;
		if (o.ina.get(k) !== t.maps.ina[k])
			return `key ${k} is ${o.ina.get(k) ? '' : 'not '}in a's lanes, the design's ${t.maps.ina[k]}`;
		if (o.inb.get(k) !== t.maps.inb[k])
			return `key ${k} is ${o.inb.get(k) ? '' : 'not '}in another member's lanes, the design's ${t.maps.inb[k]}`;
	}
	for (const [sv, got] of o.asked) {
		const [s, v] = sv.split('#') as [string, string];
		const want = design_asked(t, s, v);
		if (got !== want)
			return `a request of person ${s} with browser ${v} gets ${got}, the design's ${want}`;
	}
	if (said !== null) {
		const kind = t.last.kind;
		const want = t.last.said === true;
		// `checkSplit`'s snapshot (`FlagInfo`) carries neither weights nor a holdout: what it can
		// say of those changes is held one way only (it says nothing the design does not).
		if (kind === 'weights' || kind === 'holdout') {
			if (said && !want)
				return `the code said flags_split_moved at a ${kind} change the design does not`;
		} else if (said !== want)
			return `the code ${said ? 'said' : 'did not say'} it at a ${kind} step, the design's ${want}`;
	}
	return null;
}

type Step = { kind: string; params: Params };

function params_of(s: State): Params {
	return {
		id: s.id,
		w: s.prog.w,
		tr: s.prog.tr,
		hp: s.prog.hp,
		hr: s.prog.hr,
		tick: s.now,
		overlap: false
	};
}

/** The code's declaration after the step from `s` to `t`, from the step's input alone. */
function step_of(code: Params, s: State, t: State): Step {
	const kind = t.last.kind;
	const p = { ...code };
	switch (kind) {
		case 'tick':
			p.tick = code.tick + 1;
			break;
		case 'weights':
			p.w = t.prog.w;
			break;
		case 'traffic':
			p.tr = code.tr === 1 ? 2 : 1;
			break;
		case 'holdout':
			if (t.prog.hp !== s.prog.hp) p.hp = 1;
			else p.hr = 1;
			break;
		case 'declare':
			p.overlap = true;
			break;
		default:
			throw new Error(`the rig takes no ${kind} step (no Sites at its sizes)`);
	}
	return { kind, params: p };
}

async function snapshot(b: Built): Promise<CatalogSnapshot> {
	return { v: 1, instances: { [INSTANCE]: await b.flags.catalog() } } as CatalogSnapshot;
}

async function walk(
	plan: Plan,
	path: number[],
	keys: string[],
	ss: string[],
	vs: string[]
): Promise<string | null> {
	const first = plan.states[path[0]!]!;
	let code = params_of(first);
	let o = await observe(code, keys, ss, vs);
	const d0 = differs(o, first, null);
	if (d0) return `at the start: ${d0}`;
	for (let i = 1; i < path.length; i++) {
		const s = plan.states[path[i - 1]!]!;
		const t = plan.states[path[i]!]!;
		const step = step_of(code, s, t);
		let said: boolean;
		if (step.kind === 'declare') {
			// Declaring `c` over both lanes into the instance as it is: refused, or taken.
			const fresh = build(step.params);
			said = fresh.c_threw;
			code = { ...step.params, overlap: !fresh.c_threw };
		} else {
			const before = o.built;
			code = step.params;
			const next = await observe(code, keys, ss, vs);
			said = (await checkSplit(next.built.flags as never, await snapshot(before))).some(
				(x) => x.flag === 'a'
			);
		}
		o = await observe(code, keys, ss, vs);
		const d = differs(o, t, said);
		if (d !== null) return `step ${i}, ${step.kind}: ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = process.hrtime.bigint();
	const keys = Object.keys(plan.states[0]!.maps.fl).sort();
	const nobody = keys.find((k) => !key_of(k).id)!;
	const pick = (s: number, h: number) =>
		keys.find((k) => {
			const x = key_of(k);
			return x.id && x.s === s && x.t === 0 && x.h === h && x.l === 0;
		})!;
	const ss = [nobody, pick(3, 1)];
	const vs = [nobody, pick(3, 1), pick(2, 0)];
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path, keys, ss, vs);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map((x, i) => `  ${i + 1}. ${JSON.stringify(plan.states[x]!.last)}`);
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

export function rig_setup(): void {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
}

export function rig_teardown(): void {
	vi.restoreAllMocks();
}
