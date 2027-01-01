/**
 * THE FLIGHTS KEYS RIG (internal/notes/FORMAL.md, "Rigs"): a real `flights()` over number keys,
 * driven along every step of the design FlightsRoom (internal/formal/designs/FlightsRoom.tla:
 * `keep`, `max` and `weigh`) or FlightsWorld (internal/formal/designs/FlightsWorld.tla: a keyed
 * `world()` and `touches`). The lines it walks: `get(key, { fresh })` (no signal, no priority),
 * a revalidation (`void get(key, { fresh: true })`), `peek(key)`, a kept answer's time running out,
 * and, in FlightsWorld, `bump([key])` and `bump()` of the world.
 *
 * Each walk has a flights (and a world) of its own. The work is the rig's own code: each call of
 * `run` is held until the design's step lands it, with an answer that names its key and carries
 * what the design's step gives it (a weight, the world key it touches or none, and whether it is
 * kept: `keep` gives `KEEP` ms or 0; `weigh` reads the weight; `touches` the key). A kept answer's
 * time runs out by the rig's clock (`clock.mono`) moving `KEEP` ms. A landing the design does not keep
 * whatever `keep` says (an answer heavier than `max`, or one whose world key moved while it was
 * out) is walked with `keep` on, so the code's refusal is what keeps it out.
 *
 * After each step the code's microtasks run out (`settle`), and the rig compares each caller (idle,
 * waiting, the answer of which key, or STALE) and what `peek(key)` shows of each key (nothing, a
 * flight, or a kept answer with its weight or the world key it touches, and whether a flight is out
 * beside it), with the design's; in FlightsRoom also the total weight the code keeps (answers past
 * their time too, which `peek` hides) and its kept keys by when each was last used (read from the
 * flights' entries), against the design's `order`. Any message the code says is a difference.
 */
import { flights, STALE, world } from '../src/index.ts';
import { clock } from '../src/ports.ts';
import { Said, settle, walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const ROOM = 'FlightsRoom';
export const WORLD = 'FlightsWorld';

/** How long a kept answer stays; time passing moves the rig's clock this far. */
const KEEP = 1_000;

type Last = {
	kind?: string;
	k: number;
	x: number;
	w: number;
	moved?: boolean;
	aged?: number[];
	room?: number[];
};
type S = {
	fl: boolean[];
	wt?: number[];
	kept?: boolean[];
	tch?: number[];
	exp: boolean[];
	order?: number[];
	uses?: number[];
	mv?: number[][];
	caller: Record<string, string>;
	on: Record<string, number>;
	last: Last;
};

type Step =
	| { kind: 'get'; c: string; k: number; fresh: boolean }
	| { kind: 'revalidate'; k: number }
	| { kind: 'lands'; k: number; w: number; x: number; keep: boolean; moved: boolean }
	| { kind: 'passes' }
	| { kind: 'moves'; x: number }
	| { kind: 'moves_all' }
	| { kind: 'again'; c: string };

const HEARD = new Set(['answered', 'stale']);
const kept_of = (s: S, k: number): boolean =>
	s.wt !== undefined ? s.wt[k - 1]! > 0 : s.kept![k - 1]!;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function step_of(s: S, t: S): Step {
	const callers = Object.keys(s.caller);
	const got = callers.find((c) => s.caller[c] === 'idle' && t.caller[c] !== 'idle');
	if (got !== undefined) {
		const k = t.on[got]!;
		const fresh = s.fl[k - 1]
			? restarted(s, t, k) || !same(s.mv?.[k - 1], t.mv?.[k - 1])
			: kept_of(s, k) && !s.exp[k - 1] && t.caller[got] === 'waiting';
		return { kind: 'get', c: got, k, fresh };
	}
	const again = callers.find((c) => HEARD.has(s.caller[c]!) && t.caller[c] === 'idle');
	if (again !== undefined) return { kind: 'again', c: again };
	if (t.last.kind === 'move') return { kind: 'moves', x: t.last.x };
	if (t.last.kind === 'all') return { kind: 'moves_all' };
	const landed = s.fl.findIndex((f, i) => f && !t.fl[i]);
	if (landed >= 0) {
		const k = landed + 1;
		const unchanged =
			s.wt !== undefined
				? same([s.wt, s.exp, s.order, s.uses], [t.wt, t.exp, t.order, t.uses])
				: same([s.kept, s.tch, s.exp], [t.kept, t.tch, t.exp]);
		return {
			kind: 'lands',
			k,
			w: t.last.w,
			x: t.last.kind === 'land' ? t.last.x : 0,
			keep: !unchanged || (t.last.room?.length ?? 0) > 0,
			moved: t.last.moved === true
		};
	}
	const started = s.fl.findIndex((f, i) => !f && t.fl[i]);
	if (started >= 0) return { kind: 'revalidate', k: started + 1 };
	if (!same(s.exp, t.exp)) return { kind: 'passes' };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

/** A fresh get of key k while its flight is out ends that flight: its callers get STALE. (With none
 *  waiting and no world key moved, a fresh get and a join reach the same state, one step: walked as
 *  a join.) */
function restarted(s: S, t: S, k: number): boolean {
	return Object.keys(s.caller).some(
		(c) => s.caller[c] === 'waiting' && s.on[c] === k && t.caller[c] === 'stale'
	);
}

export const describe_step = (a: State, b: State): string => {
	const step = step_of(a as unknown as S, b as unknown as S);
	switch (step.kind) {
		case 'get':
			return `${step.c} gets key ${step.k}${step.fresh ? ' fresh' : ''}`;
		case 'revalidate':
			return `key ${step.k} is revalidated`;
		case 'lands':
			return `key ${step.k}'s flight lands (weight ${step.w}, touching ${step.x || 'nothing'})${step.keep ? ', kept' : ', not kept'}`;
		case 'passes':
			return 'time passes a keep';
		case 'moves':
			return `world key ${step.x} moves`;
		case 'moves_all':
			return 'the whole world moves';
		default:
			return `${step.c} is ready to ask again`;
	}
};

type Answer = { k: number; w: number; x: number; keep: boolean };
type Heard =
	| { kind: 'idle' }
	| { kind: 'waiting' }
	| { kind: 'answered'; k: number }
	| { kind: 'stale' }
	| { kind: 'other'; what: string };

/** Walks `path` of `plan` on a flights of its own; what differed, or null. */
async function walk(name: string, plan: Plan, path: number[], max: number): Promise<string | null> {
	const states = path.map((i) => plan.states[i]! as unknown as S);
	const keys = states[0]!.fl.length;
	const callers = Object.keys(states[0]!.caller);
	let now = 0;
	const clocks = clock as { mono: () => number };
	const mono = clocks.mono;
	clocks.mono = () => now;
	const said = new Said();
	const runs = new Map<number, (a: Answer) => void>();
	const heard = new Map<string, Heard>(callers.map((c) => [c, { kind: 'idle' }]));
	said.install();
	try {
		const w = world.keyed<number>();
		const run = (k: number) => new Promise<Answer>((resolve) => runs.set(k, resolve));
		const keep = (a: Answer) => (a.keep ? KEEP : 0);
		const f =
			name === ROOM
				? flights<number, Promise<Answer>>({ run, keep, max, weigh: (a: Answer) => a.w })
				: flights<number, Promise<Answer>, number>({
						run,
						keep,
						world: w,
						touches: (a: Answer) => (a.x === 0 ? [] : [a.x])
					});
		for (let i = 1; i < states.length; i++) {
			const s = states[i - 1]!;
			const t = states[i]!;
			const step = step_of(s, t);
			switch (step.kind) {
				case 'get': {
					const c = step.c;
					heard.set(c, { kind: 'waiting' });
					f.get(step.k, { fresh: step.fresh }).then(
						(v) =>
							heard.set(
								c,
								v === STALE
									? { kind: 'stale' }
									: typeof v === 'object' && v !== null && 'k' in v
										? { kind: 'answered', k: (v as Answer).k }
										: { kind: 'other', what: String(v) }
							),
						(e: unknown) =>
							heard.set(c, { kind: 'other', what: e instanceof Error ? e.message : String(e) })
					);
					break;
				}
				case 'revalidate':
					void f.get(step.k, { fresh: true });
					break;
				case 'lands': {
					const land = runs.get(step.k);
					if (land === undefined) return `step ${i}: key ${step.k} has no run out to land`;
					runs.delete(step.k);
					// (an answer the design does not keep whatever `keep` says, heavier than `max` or whose
					// world moved, is landed with `keep` on: the code's refusal is what keeps it out)
					const refused = name === ROOM ? step.w > max : step.moved;
					land({ k: step.k, w: step.w, x: step.x, keep: step.keep || refused });
					break;
				}
				case 'passes':
					now += KEEP;
					break;
				case 'moves':
					w.bump([step.x]);
					break;
				case 'moves_all':
					w.bump();
					break;
				default:
					heard.set(step.c, { kind: 'idle' });
			}
			await settle();
			const d = differs(t, keys, (k) => f.peek(k), f as unknown as Room, heard, said);
			if (d !== null) return `step ${i} (${describe_step(s, t)}): ${d}`;
		}
		return null;
	} catch (error) {
		return `a step threw: ${error instanceof Error ? error.stack : String(error)}`;
	} finally {
		said.uninstall();
		clocks.mono = mono;
	}
}

const heard_said = (h: Heard): string =>
	h.kind === 'answered'
		? `answered for key ${h.k}`
		: h.kind === 'other'
			? `given ${h.what}`
			: h.kind;

/** What the room of a flights holds inside: its entries by key (each with what it keeps and when it
 *  was last used) and the total weight kept. */
type Room = {
	_entries: Map<number, { held: { weight: number } | null; used: number }>;
	_weight: number;
};

/** What the code shows that the design's `t` does not, or null. */
function differs(
	t: S,
	keys: number,
	peek: (k: number) => unknown,
	room: Room,
	heard: Map<string, Heard>,
	said: Said
): string | null {
	for (const [c, h] of heard) {
		const want: Heard =
			t.caller[c] === 'answered'
				? { kind: 'answered', k: t.on[c]! }
				: ({ kind: t.caller[c] } as Heard);
		if (heard_said(h) !== heard_said(want))
			return `${c} is ${heard_said(h)} in the code, ${heard_said(want)} in the design`;
	}
	for (let k = 1; k <= keys; k++) {
		const p = peek(k) as { kind: string; answer?: Answer; flying?: boolean } | undefined;
		const code =
			p === undefined
				? 'nothing'
				: p.kind === 'flying'
					? 'a flight'
					: `an answer of ${t.wt !== undefined ? `weight ${p.answer?.w}` : `touching ${p.answer?.x || 'nothing'}`}${p.flying ? ' beside a flight' : ''}`;
		const fl = t.fl[k - 1]!;
		const design =
			kept_of(t, k) && !t.exp[k - 1]
				? `an answer of ${t.wt !== undefined ? `weight ${t.wt[k - 1]}` : `touching ${t.tch![k - 1] || 'nothing'}`}${fl ? ' beside a flight' : ''}`
				: fl
					? 'a flight'
					: 'nothing';
		if (code !== design) return `peek(${k}) shows ${code} in the code, ${design} in the design`;
	}
	if (t.wt !== undefined) {
		const total = t.wt.reduce((a, b) => a + b, 0);
		if (room._weight !== total)
			return `the code keeps a weight of ${room._weight}, the design ${total} (answers past their time too)`;
		const used = [...room._entries]
			.filter(([, e]) => e.held !== null)
			.sort(([, a], [, b]) => a.used - b.used)
			.map(([k]) => k);
		if (!same(used, t.order))
			return `the code's kept keys, least recently used first, are ${JSON.stringify(used)}, the design's ${JSON.stringify(t.order)}`;
	}
	if (said.lines.length > 0) return `the code said ${said.lines[0]!.text}`;
	return null;
}

/** Walks every one of `plan`'s walks of design `name`; what differed, each with its walk. */
export function walks(
	name: string,
	plan: Plan & { sizes: Readonly<Record<string, string>> },
	stop_at_first: boolean
): Promise<string[]> {
	const max = Number(plan.sizes.Max ?? 1000);
	return walk_all(name, plan, (path) => walk(name, plan, path, max), describe_step, stop_at_first);
}
