/**
 * `pnpm formal`: every model at its small sizes, and every planted bug.
 *
 * - Each design is checked with no bug planted, from the `Spec` the run builds (fairness on what it
 *   owes, and nothing else): every invariant, action property and liveness property must hold, and
 *   so must `HELD`: what each one it owes started ends, only the app starts work, an owed step is
 *   only ever of work that started, and while any work is started an owed step can be taken. A run
 *   that finds no state fails: it checks nothing.
 * - Each planted bug starts from the design's own initial states: every initial state of its run is
 *   one of the design's with no bug planted (`StartsAsTheDesign`), and there is at least one.
 * - Each planted bug is checked alone, against the one property it names (or `GoesOnOrRests`
 *   alone, for a bug that leaves the design stuck): the checker must find it broken, or the
 *   property checks nothing. Its counterexample is written, in plain words, to
 *   `traces/<model>.<bug>.txt`.
 * - Every property must have a planted bug, and every name in a model's `today` must be one of its
 *   planted bugs. A model that owes anything needs a planted bug that only a progress check finds:
 *   one that leaves it stuck or breaks a liveness property, and passes every safety check. Each
 *   such bug must also break `WhatStartedEnds`, so a `Busy` narrower than the work hides none.
 * - A design and its properties read each set of names `LEAST` says is read whole (`Regions`)
 *   whole: a module the run reads that names one, or a property that picks one, is refused
 *   (`one_of`). A set of names the design tells apart is said so in `LEAST` (`by_name`, with why).
 * - Each model's sizes are at least their `LEAST`, kept apart from the model, and a constant that is
 *   no size is held to the value `LEAST` gives it (`too_small`). The model runs at every size
 *   `LEAST` keeps, no module the run reads defines one, and the design's `Init` and steps read
 *   each constant it runs at (`size_dodged`).
 * - A property holds of every element of a set it ranges over alike: it tells them apart only by
 *   state (`narrowed`). A liveness property leads from a call of its promise to a call of the
 *   same promise over the same words (`live_shape`).
 * - A bug is planted in a step, never in a property: a property that reads `Bug`, through any
 *   definition it reads on down, is refused (`planted_in_property`).
 * - A planted bug changes what a step does, or takes a step away, and never lets one be taken where
 *   the design cannot: in every state of the design's own run, each step `App` and `OwedBy` name
 *   that can change the state with a bug it reads planted can be taken with no bug planted
 *   (`bug_adds_step`); and each step, at each value it ranges over, is taken somewhere in that run
 *   (`never_taken`). A guard, range or argument on the way to a step reads no bug (`Step`).
 * - Every operator a promise the design instances defines is read by a property the model lists,
 *   or waived by name with a reason (`unread`, `promise_unread`).
 * - The temporal shape is the run's: `~>` once in a liveness property, `[][A]_vars` once in an
 *   action property, nothing else in any module it reads (`temporal`).
 * - A design that calls app code names the variables that hold what the app does there
 *   (`app_calls`), and `APP_CODE`, kept apart from the models, lists the kinds of app code it calls,
 *   the moves the docs allow in each, and the values those variables take. The run writes every
 *   predicate over them itself, the same for every region and attempt, and gives each move its effect (`APP_MOVES`: a leave takes one
 *   region off the page, a touch starts an armed wake), and every piece of app code may throw and
 *   may return (`ANYWHERE_DOES`). In every state where the app acts (inside app code, where any
 *   step of the app can be taken, or at rest), wherever a move can start, the app's own step takes
 *   it, with its effect and while the same app code still runs, exactly where the model's limit
 *   holds (`AppMay_<move>`, `AppWhen(r) <=> ENABLED <<App /\ effect /\ AppRunning' =
 *   AppRunning>>_vars`), checked with the design: so a design that lets the app do less, in its own
 *   code or out, fails by the move's name, a limit refuses a move only where a size is spent, and
 *   no throw or return can stand in for a move. And each kind of app code is reached
 *   (`NeverInAppCode_<kind>` must fail), and each move can start somewhere inside each kind
 *   (`AppMayReach_<move>_<kind>` must fail), so a design that never calls some app code, or a limit
 *   that never holds in it, cannot pass by holding of nothing. A limit reads only the model's sizes.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker, isMainThread } from 'node:worker_threads';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { read_modules, run_check, type Checked } from './checker.ts';
import { MACHINES_DIR, ROOT } from './machines.ts';
import { DEADLOCK, MODELS, type AppCalls, type Model } from './models.ts';
import { steps } from './trace.ts';

const FORMAL = join(ROOT, 'internal', 'formal');
const TRACES = join(FORMAL, 'traces');

/**
 * What every design is held to, beside its own properties, written once here for all of them. Each
 * design says, for each one it owes, `Busy(o)`: o has work started that has not ended, a state
 * predicate written from the docs' promise (a handler posted and not done, a job pushed and not
 * released), never from the guards of the steps it owes. The run builds `Rests` from it (nothing
 * is busy, and nothing changes), and holds the design to:
 *
 * - `GoesOnOrRests`: while any work is started, a step the design owes can be taken and changes
 *   something. Only an owed step counts: an app's step (a post, a close, a cancel) is the app's
 *   choice, so it never stands in for the design's own progress, and a step that changes nothing
 *   never hides a stuck state.
 * - `BusyWhileOwed`: a step owed by o is only ever of work o started: `Busy(o)` is never narrower
 *   than what o is owed.
 * - `OnlyTheAppStartsWork`: an owed step never starts work for anyone. So owed steps can never pass
 *   work from one to another for ever, each one briefly done on every lap.
 * - `WhatStartedEnds`: for each one owed, `Busy(o) ~> ~Busy(o)`. Weak fairness on `OwedBy(o)` is
 *   met by owed steps that go round for ever without ending; this is not, so every one in `Owers`
 *   is held to a liveness property even when the design states none of its own.
 * - `OwesSomething`, or `OwesNothing` for a model that says why it owes nothing (`owes_nothing`):
 *   `Owers` is not empty, or is.
 */
const STUCK = 'GoesOnOrRests';
const ENDS = 'WhatStartedEnds';
const SAFE = {
	invariants: ['BusyWhileOwed'],
	properties: ['OnlyTheAppStartsWork']
};
const HELD = {
	invariants: [STUCK, ...SAFE.invariants],
	properties: [...SAFE.properties, ENDS]
};

const FAIRNESS = /\b[WS]F_/;
const ENABLED = /\bENABLED\b/;
const PLANTED = 'Planted';
const BUGS = /\bBugs\b/;
/** A string, or `Bug` and what it is called with: a `Bug` inside a string is none. */
const BUG = /"[^"]*"|\bBug\b(?:\([^)]*\))?/g;
const BY_NAME = /^Bug\("\w+"\)$/;
const STARTS = 'StartsAsTheDesign';
const BUG_STEPS = 'BugAddsNoStep';
const STEPS_THERE = 'StepsThere';
const STEPS_TAKEN = 'StepsTaken';
const APP_MAY = 'AppMay_';
const APP_REACH = 'AppMayReach_';
const NEVER_IN_APP = 'NeverInAppCode_';
/** The moves every piece of app code may take, wherever it runs. */
const ANYWHERE = ['throw', 'return'] as const;

/** What each move the docs let the app take inside its own code does, written by the run over the
 *  variables the design's `app_calls` names (`AppOnPage(r)`, `AppArmed(r)`, `AppWaking(r)`,
 *  `AppRegions`, which `app_may` writes): where it
 *  can start (`from`, of the region `r`), and what the step that takes it does (`to`). A step of
 *  the design with that effect, taken while the same app code is still running, is the move: never
 *  a throw or a return, and never a step the model names. */
export const APP_MOVES: Readonly<Record<string, { readonly from: string; readonly to: string }>> = {
	leave: {
		from: 'AppOnPage(r)',
		to: "~AppOnPage(r)' /\\ \\A q \\in AppRegions \\ {r} : AppOnPage(q)' = AppOnPage(q)"
	},
	put_back: {
		from: '~AppOnPage(r)',
		to: "AppOnPage(r)' /\\ \\A q \\in AppRegions \\ {r} : AppOnPage(q)' = AppOnPage(q)"
	},
	touch: { from: 'AppOnPage(r) /\\ AppArmed(r)', to: "AppWaking(r)'" },
	navigate_away: {
		from: '\\E q \\in AppRegions : AppOnPage(q)',
		to: "\\A q \\in AppRegions : ~AppOnPage(q)'"
	}
};

/** What throwing and returning do: the app code that ran is done with. A throw either fails it for
 *  good (what the design keeps of failures changes) or runs the same code again; a return moves on
 *  from it and fails nothing. */
const ANYWHERE_DOES: Readonly<Record<(typeof ANYWHERE)[number], string>> = {
	throw: "AppRunning' # AppRunning /\\ (AppFailed' # AppFailed \\/ AppSite' = AppSite)",
	return: "AppRunning' # AppRunning /\\ AppSite' # AppSite /\\ AppFailed' = AppFailed"
};

/** What a design that calls app code must let the app do there, by model: the kinds of app code it
 *  calls and the moves the docs let the app take in each, past throwing and returning; and the
 *  values the variables its `app_calls` names take. Kept apart from the models, so a model cannot
 *  leave a move out, or narrow where one can start.
 *
 *  - `call`: the field of the app code running that holds its kind, the kind while none runs, and
 *    the field that holds its attempt (every other field names its site).
 *  - `states`: a region's place on the page, and its wake armed and waking. */
export interface AppCode {
	readonly kinds: readonly string[];
	readonly moves: readonly string[];
	readonly call: {
		readonly kind: string;
		readonly idle: string;
		readonly attempt: string;
	};
	readonly states: {
		readonly on_page: string;
		readonly armed: string;
		readonly waking: string;
	};
}

/** RegionWake (flows/region-wake.md): the app's module code, its component's code, its first
 *  effects and a later render may each take any region off the page, put one back, touch one or
 *  navigate away. */
export const APP_CODE: Readonly<Record<string, AppCode>> = {
	RegionWake: {
		kinds: ['module', 'mount', 'effects', 'render'],
		moves: ['leave', 'put_back', 'touch', 'navigate_away'],
		call: { kind: 'kind', idle: 'none', attempt: 'n' },
		states: { on_page: 'in', armed: 'armed', waking: 'waking' }
	}
};
const INIT_ONLY = 'InitOnly';

/** What the run holds one constant of a model to, kept apart from the model (`LEAST`):
 *
 *  - a number: its least size, a set by how many it holds, a number by its value. A set of strings
 *    takes one of the next two instead, so none is read either way by default;
 *  - `whole`: a set of names the design and its properties read whole (`Regions`): it holds at
 *    least that many, and no module the run reads names one, and no property picks one
 *    (`one_of`);
 *  - `by_name`: a set of names the design tells apart, each its own case (`Kinds = {"css",
 *    "js"}`): it holds at least that many, and the design may name each one; `why` says why they
 *    differ;
 *  - `is`: a constant that is no size (a policy, a mode), held to exactly that value, as written
 *    in the configuration; `why` says why that value. */
export type Least =
	| number
	| { readonly whole: number }
	| { readonly by_name: number; readonly why: string }
	| { readonly is: string; readonly why: string };

/** The least size of each model's constants, kept apart from the models (`Least`). Each is the
 *  size the model is checked at today, where every move the app may take is taken more than once
 *  and every planted bug shows (RegionWake at one leave or one visit hides `no_detached_check`,
 *  `no_stale_end` and `late_asks_turn`; at one region, a touch inside a mount). A model run below
 *  its least size, with a constant that has none, or with a set of strings not said to be read
 *  whole or by name, is refused by name, so no model passes by being too small to show what it
 *  checks, or by reading one name of a set where it holds of all. */
export const LEAST: Readonly<Record<string, Readonly<Record<string, Least>>>> = {
	Moves: { Observers: 2, MaxMoves: 3 },
	Waits: { Waiters: { whole: 2 } },
	Whole: { Parts: { whole: 2 } },
	Scope: { Cleanups: 3 },
	ScopeHolds: { Holds: 3, Tasks: 2 },
	Flights: { Callers: { whole: 2 }, MaxFlights: 3, Attempts: 2 },
	FlightsRoom: { Keys: 3, Callers: { whole: 1 }, Max: 2 },
	FlightsWorld: { Keys: 2, Callers: { whole: 2 }, WKeys: 1 },
	Stage: { MaxSteps: 3 },
	World: { Keys: 3, KeysKept: 2, MaxMoves: 3 },
	Cache: {
		Keys: 4,
		Pinned: {
			is: '{1, 2}',
			why: 'two keys whose values are pinned, enough to fill `max`, beside two a set may let go'
		},
		Max: 2,
		MaxSets: 3,
		MaxStamp: 1
	},
	CacheNotices: { Keys: 3, Max: 2, MaxSets: 3 },
	Registry: { Owners: 2, MaxAdds: 3 },
	KeyedRegistry: { Owners: 2, Keys: 2, MaxSets: 3 },
	Policy: {
		Attempts: 4,
		FirstWait: { is: '0', why: 'a wait of 0: the next try goes out at once, with no timer' },
		LastWait: {
			is: '2',
			why: 'a wait of 2 ticks, repeated past the list: with a deadline of 7 a fifth try still fits, and a try out longer leaves too little time to wait'
		},
		Deadline: 7
	},
	Queue: { Jobs: 3, Max: 1 },
	QueueRules: { Jobs: 3, Max: 2, WMax: 1, MaxYieldThrows: 1 },
	Outbox: { Items: { whole: 3 }, Attempts: 2 },
	OutboxRetries: { Items: { whole: 2 }, Attempts: 2, MaxSends: 2 },
	Lock: { Owners: { whole: 3 }, MaxTokens: 4, MaxAsks: 3 },
	Mailbox: { Handlers: 3, MaxWaits: 2 },
	MailboxWaits: { Handlers: 2, MaxWaits: 2 },
	RegionWake: { Regions: { whole: 2 }, MaxVisits: 2, MaxLeaves: 2, MaxRenders: 1 },
	RegionHole: {
		Addresses: { whole: 2 },
		MaxVisits: 2,
		MaxFetches: 2,
		MaxTries: 2,
		MaxArrivals: 1
	},
	LiveTick: { Addresses: { whole: 2 }, MaxData: 2, MaxStamps: 3, MaxVisits: 2, MaxIslands: 1 },
	PageRetry: { N: 3, Attempts: 3, Budget: 2 },
	IslandCodeLoad: { N: 2, MaxAsks: 2, Rounds: 2, MaxDeploys: 2 },
	HydrateDrain: { N: 2 },
	PageLookup: { N: 3, Max: 2 },
	KeptFacts: { Visitors: { whole: 2 }, Writers: { whole: 2 }, MaxWrites: 1, MaxViews: 1, Keep: 2 },
	RenderCache: {
		Sessions: { whole: 2 },
		MaxCalls: 3,
		Max: 2,
		Ttl: {
			is: '1',
			why: 'time passes a whole ttl at a time: a tick lets every entry kept before it go'
		}
	},
	FlagDecide: {
		Visitors: {
			by_name: 2,
			why: 'one visitor lands in each bucket of the flag: the hash is fixed'
		},
		MaxReqs: 2,
		MaxReads: 2
	},
	DevServers: { Plugins: { whole: 2 }, S: 3, MaxBuilds: 2 },
	ImageBuildEnd: { MaxBuilds: 2, MaxEdits: 1 },
	ContentCollection: { MaxVisits: 2, MaxEdits: 1, MaxFaults: 1, MaxFails: 1 },
	StoredPage: { MaxReqs: 2, MaxClears: 1 },
	StreamedStore: {
		MaxReqs: 3,
		Cap: {
			is: '2',
			why: 'the cap is checked before a joiner enters the flight, so at 1 no request joins; at 2 one joins, and a third, at the cap, waits'
		}
	},
	VaryTree: {
		MaxReqs: 3,
		Cap: {
			is: '2',
			why: 'the cap is checked before a joiner enters a flight, so at 1 no request ever joins; at 2 one joins and a third, at the cap, waits'
		},
		Ttl: {
			is: '2',
			why: 'two ticks: a render that took one tick is still stored, and its leaf read at its start ends a tick before one aged from its put'
		},
		MaxTime: 2,
		Shares: {
			is: 'TRUE',
			why: 'a shared render (the region render cache) is checked beside the request-owned one; FALSE drops its mode'
		}
	},
	TagIndex: { Tags: { whole: 2 }, MaxGets: 2, MaxPubs: 2 },
	BatchStream: { MaxSlots: 2 },
	LateStream: { MaxYields: 1, MaxRegions: 2 },
	CookieCarry: { Names: { whole: 2 }, MaxWrites: 2, MaxStates: 1 },
	Vary: { MaxReqs: 2 },
	Verdict: {},
	EdgeWalk: {},
	PageFresh: {},
	KvsPublish: {},
	View: { MaxReqs: 2 },
	FirstVisitRace: { MaxReqs: 3, MaxReads: 2 },
	BatchAsk: { MaxReads: 2 },
	ExperimentFloor: {
		Sites: {
			by_name: 2,
			why: 'the edge mints and logs a first visit; origin only mints'
		}
	},
	StoredAssignment: {
		Keys: 3,
		Changes: {
			by_name: 3,
			why: 'a rotation, a revision and a week each change what a later request reads differently'
		},
		Awaits: 2
	},
	Navigation: { Pages: { whole: 2 }, MaxSteps: 4 },
	RewriteScan: { MaxPieces: 9, MaxDepth: 4 },
	SignedHop: {
		MaxCalls: 3,
		MaxSends: 3,
		Max: 2,
		Skew: {
			is: '1',
			why: "a tick is the window's step: one tick each side is the window, the edge and one past it"
		},
		MaxTime: 4
	},
	PeerMount: { MaxReads: 3, MaxChanges: 1, MaxPosts: 1, Origins: 2 },
	PeerProbe: {},
	PeerEndpoint: { Origins: 2 },
	ScrollHold: { Regions: { whole: 2 } },
	History: { Pages: { whole: 2 }, MaxSteps: 5 },
	HistoryPlace: { MaxSteps: 5 },
	SoftRefresh: { Pages: { whole: 2 }, MaxCalls: 2, MaxNavs: 2 },
	FormContinuity: { Pages: { whole: 2 }, MaxTypes: 2, MaxNavs: 2 },
	PageSheets: { Pages: { whole: 2 }, MaxNavs: 2, MaxHoles: 1 },
	DevtoolsDock: {
		Pages: { whole: 2 },
		Tabs: { by_name: 2, why: 'the Page tab reads the page; the Lens tab stands for every other' },
		MaxClicks: 3,
		MaxMeasures: 2,
		MaxNavs: 2
	},
	DeployThaw: {
		Peers: { whole: 2 },
		Rounds: {
			is: '10',
			why: "the deploy thaw's rounds, fixed in the code: the notice is sent to the peers that missed it for 10 rounds"
		}
	},
	ThawNotices: {
		Peers: { whole: 2 },
		MaxTries: {
			is: '4',
			why: "the tries of the federation's peer policy, fixed in the code: a peer is tried up to 4 times"
		}
	}
};

/** The names of a constant written as a set of strings (`{"r1", "r2"}`), or null. */
const names_in = (value: string): string[] | null =>
	/^\{\s*"[^"]*"(?:\s*,\s*"[^"]*")*\s*\}$/.test(value.trim())
		? [...value.matchAll(/"([^"]*)"/g)].map((n) => n[1]!)
		: null;

/** The elements of a set's text written out (`<<"a", 1>>, {1, 2}`): split at its commas outside
 *  any tuple, set, record, call or string. */
function elements(text: string): string[] {
	const out: string[] = [];
	let depth = 0;
	let from = 0;
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i]!;
		if (c === '"') quoted = !quoted;
		else if (quoted) continue;
		else if (text.startsWith('<<', i) || text.startsWith('>>', i)) {
			depth += c === '<' ? 1 : -1;
			i++;
		} else if ('([{'.includes(c)) depth++;
		else if (')]}'.includes(c)) depth--;
		else if (c === ',' && depth === 0) {
			out.push(text.slice(from, i));
			from = i + 1;
		}
	}
	out.push(text.slice(from));
	return out.filter((e) => e.trim() !== '');
}

/** Why `m`'s sizes are refused, or null: a constant with no entry in `least`, one below its least
 *  size, a set of strings not said to be read whole or by name, one said to be a set of names that
 *  is none, or one held to a value it does not have. */
function too_small(
	m: Model,
	least: Readonly<Record<string, Readonly<Record<string, Least>>>>
): string | null {
	for (const [k, v] of Object.entries(m.constants)) {
		const held = least[m.name]?.[k];
		if (held === undefined)
			return `${m.name}: ${k} has no least size (LEAST, run.ts): every size a model is run at has one, kept apart from the model, so no model passes by being too small to show what it checks`;
		const text = v.trim();
		const names = names_in(text);
		if (typeof held === 'object' && 'is' in held) {
			if (text !== held.is.trim())
				return `${m.name}: ${k} = ${text}, and LEAST holds it to ${held.is}: a constant that is no size is run at the value said apart from the model`;
			continue;
		}
		if (typeof held === 'object') {
			const floor = 'whole' in held ? held.whole : held.by_name;
			if (names === null)
				return `${m.name}: ${k} = ${text} is no set of names, and LEAST says it is one (${'whole' in held ? 'whole' : 'by_name'})`;
			if (names.length < floor)
				return `${m.name}: ${k} has ${names.length}, below its least size, ${floor}`;
			continue;
		}
		if (names !== null)
			return `${m.name}: ${k} is a set of names, and LEAST gives it a plain size: say whether the design reads it whole ({ whole: n }, as Regions) or tells its names apart ({ by_name: n, why }), so no set is read either way unsaid`;
		if (text.startsWith('{') && text.endsWith('}')) {
			const count = elements(text.slice(1, -1)).length;
			if (count < held) return `${m.name}: ${k} has ${count}, below its least size, ${held}`;
		} else if (!/^\d+$/.test(text))
			return `${m.name}: ${k} = ${v} is no size (a set or a number): hold it to its value in LEAST ({ is, why }), so the run can hold it to something`;
		else if (Number(text) < held)
			return `${m.name}: ${k} = ${text} is below its least size, ${held}`;
	}
	for (const [k, held] of Object.entries(least[m.name] ?? {}))
		if (m.constants[k] === undefined)
			return `${m.name}: its model runs no ${k}, and LEAST holds it to ${typeof held === 'number' ? `at least ${held}` : 'is' in held ? held.is : `at least ${'whole' in held ? held.whole : held.by_name}`}: a size LEAST keeps is a constant the model runs at, never one the design fixes for itself`;
	return null;
}

/** The steps of a design, and where it starts: what a constant must be read by to size it. */
const RUN_BY = 'Init App Owers OwedBy';

/** Why `m`'s sizes are kept in name only, or null: a module its run reads defines a constant
 *  `least` holds as an operator of its own (so the design runs at a size of its choosing), or the
 *  design's `Init` and steps read a constant its model runs at through no definition (so the size
 *  checks nothing). */
function size_dodged(
	m: Model,
	modules: Modules,
	least: Readonly<Record<string, Readonly<Record<string, Least>>>>
): string | null {
	const held = Object.keys(least[m.name] ?? {});
	if (held.length > 0)
		for (const name of read_by(m, modules)) {
			const defined = defines(modules[name]!.plain, held);
			if (defined !== null)
				return `${m.name}: ${name}.tla defines ${defined}, a constant LEAST gives a least size: a size is the model's to run at, so no design fixes its own below the floor`;
		}
	const read = reached(names_of(m, modules), RUN_BY, new Set(Object.keys(m.constants)));
	for (const k of Object.keys(m.constants))
		if (!read.has(k))
			return `${m.name}: neither Init nor any step of ${m.name}.tla reads ${k}, through any definition: a size its model runs at sizes what the design does, or its least size holds of nothing`;
	return null;
}

/** The modules a run of `m` reads, of those `plain_of` gives the plain text of: its design and
 *  machine, and every module they extend (and, unless `extended_only`, instance), on down. */
function walk_modules(
	m: Model,
	plain_of: (name: string) => string | undefined,
	extended_only: boolean
): string[] {
	const seen: string[] = [];
	const next = [m.name, ...(m.over === undefined || extended_only ? [] : [m.over])];
	for (let name = next.shift(); name !== undefined; name = next.shift()) {
		if (seen.includes(name)) continue;
		const text = plain_of(name);
		if (text === undefined) continue;
		seen.push(name);
		for (const e of text.matchAll(/^EXTENDS\s+(\w+(?:\s*,\s*\w+)*)/gm))
			for (const n of e[1]!.split(',')) next.push(n.trim());
		if (!extended_only) for (const i of text.matchAll(/\bINSTANCE\s+(\w+)/g)) next.push(i[1]!);
	}
	return seen;
}

const read_by = (m: Model, modules: Modules, extended_only = false): string[] =>
	walk_modules(m, (name) => modules[name]?.plain, extended_only);

/** Every module of `texts` a run of `m` reads, scanned (`scans` keeps each one's scan for the next
 *  model), or why each one that is refused is. The checker is given these modules alone, so it
 *  reads none the run has not. */
function scanned_for(
	m: Model,
	texts: Readonly<Record<string, string>>,
	scans: Map<string, Scanned>
): Modules | string[] {
	const modules: Record<string, Module> = {};
	const refusals: string[] = [];
	const plain_of = (name: string): string | undefined => {
		const text = texts[name];
		if (text === undefined) return undefined;
		let scanned = scans.get(name);
		if (scanned === undefined) scans.set(name, (scanned = scan_module(text)));
		if (!scanned.ok) {
			refusals.push(
				`${m.name}: ${name}.tla, ${scanned.reason} (the run reads only what the checker is sure to read the same way)`
			);
			return '';
		}
		modules[name] = { text, code: scanned.code, plain: scanned.plain };
		return scanned.plain;
	};
	walk_modules(m, plain_of, false);
	return refusals.length > 0 ? refusals : modules;
}

/** The first of `names` that `text` defines, however it is spaced, or null. */
function defines(text: string, names: readonly string[]): string | null {
	const at = new RegExp(
		String.raw`^[ \t]*(?:(?:LOCAL|LET)\s+)?(${names.join('|')})\s*${PARAMETERS}?\s*==`,
		'm'
	).exec(text);
	return at === null ? null : at[1]!;
}

/** The model's sets of names its design reads whole (`whole` in `least`, such as `Regions`),
 *  each with its names. */
function name_sets(
	m: Model,
	least: Readonly<Record<string, Readonly<Record<string, Least>>>>
): [string, string[]][] {
	return Object.entries(m.constants).flatMap(([k, v]): [string, string[]][] => {
		const held = least[m.name]?.[k];
		const names = names_in(v);
		return typeof held === 'object' && 'whole' in held && names !== null ? [[k, names]] : [];
	});
}

/** Why `m` is refused for reading one of a set of names apart from the rest, or null: a module
 *  its run reads names one (`"r1"`), or a property picks one (a `CHOOSE` over the set, through
 *  any definition it reads). A design and its properties read each set of names whole, so the
 *  design is the same for every name, and every property holds of every one. */
function one_of(
	m: Model,
	modules: Modules,
	least: Readonly<Record<string, Readonly<Record<string, Least>>>>
): string | null {
	const sets = name_sets(m, least);
	if (sets.length === 0) return null;
	for (const name of read_by(m, modules)) {
		const text = modules[name]!.code;
		for (const [set, names] of sets)
			for (const n of names)
				if (text.includes(`"${n}"`))
					return `${m.name}: ${name}.tla names "${n}", one of ${set}: a design and its properties read a set of names whole, never one name, so the design is the same for each and every property holds of every one`;
	}
	const names = names_of(m, modules);
	const set_names = new Set(sets.map(([set]) => set));
	for (const p of [...m.invariants, ...m.properties, ...m.liveness]) {
		const seen = new Set<string>();
		const next = [p];
		for (let d = next.shift(); d !== undefined; d = next.shift()) {
			const body = names.defs.get(d);
			if (body === undefined || seen.has(d)) continue;
			seen.add(d);
			for (const pick of body.matchAll(/\bCHOOSE\s+\w+\s*\\in\s*([^:]*):/g))
				for (const set of reached(names, pick[1]!, set_names))
					return `${m.name}: ${p} picks one of ${set} (CHOOSE${d === p ? '' : `, through ${d}`}): a property holds of every name of a set, never of one picked`;
			for (const id of without_strings(body).matchAll(/(?<![.!\w])[A-Za-z_]\w*/g)) next.push(id[0]);
		}
	}
	return null;
}

/** The generated machine modules, by name, as written: their `Spec` is the generator's, and the
 *  match check holds them to the code. */
const GENERATED: ReadonlyMap<string, string> = new Map(
	Object.entries(read_modules([MACHINES_DIR]))
);

/** What the run reads of a module: its text as written (the checker's), its lines between its
 *  header and its end with no comment (`code`), and those with every string empty (`plain`). */
interface Module {
	readonly text: string;
	readonly code: string;
	readonly plain: string;
}
type Modules = Readonly<Record<string, Module>>;

/** A module as `scan_module` reads it, or why it does not (`reason`, with the line). */
export type Scanned =
	| { readonly ok: true; readonly code: string; readonly plain: string }
	| { readonly ok: false; readonly reason: string };

/** A character that shows as nothing, or ends a line for some readers, past a tab and a line feed. */
const CONTROL = /(?![\t\n])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const BLANK = /^[ \t]*$/;
const MODULE_HEADER = /^-{4,}[ \t]+MODULE[ \t]+[A-Za-z_]\w*[ \t]+-{4,}[ \t]*$/;
const MODULE_END = /^={4,}[ \t]*$/;

/** The words that start a unit of a module that is no definition, past `INSTANCE`, which also
 *  stands for a definition's body. */
const UNITS =
	'EXTENDS|VARIABLES?|CONSTANTS?|ASSUME|ASSUMPTION|AXIOM|THEOREM|LEMMA|PROPOSITION|COROLLARY|RECURSIVE|USE|HIDE';
/** A line at the start of which such a unit starts. */
const UNIT = new RegExp(String.raw`^(?:${UNITS}|(?:LOCAL[ \t]+)?INSTANCE)\b`);
/** What a definition takes, one of which may be an operator (`F(_)`). */
const PARAMETERS = String.raw`(?:\((?:[^()"]|\([^()"]*\))*\)|\[[^\]"]*\])`;
/** A definition's head, at the start of a line and all on it: its name and its parameters, up to
 *  its `==`. */
const HEAD = new RegExp(
	String.raw`^(?:LOCAL[ \t]+)?([A-Za-z_]\w*)[ \t]*${PARAMETERS}?[ \t]*==(?!=)`
);
/** What tells where a definition is: its `==`, `LET` and `IN` (`field`: as a record's, no scope),
 *  and the words of a unit. */
const MARKS = new RegExp(
	String.raw`(?<def>(?<!=)==(?!=))|(?<field>(?<=\.\s*)(?:LET|IN)\b|\b(?:LET|IN)\b(?=\s*(?:\|->|:)))|\b(?<scope>LET|IN)\b|\b(?<unit>${UNITS})\b|\b(?<instance>INSTANCE)\b`,
	'g'
);

/** `module`, read one character at a time, or refused at the first thing the checker could read
 *  otherwise. It is no parser of TLA+: it reads plain `\*` comments, plain strings and definitions
 *  that start their line, and refuses the rest, so a design never hides from the run what the
 *  checker runs (test/scan-module.test.ts holds it to the checker). */
export function scan_module(module: string): Scanned {
	const no = (line: number, why: string): Scanned => ({
		ok: false,
		reason: `line ${line + 1}: ${why}`
	});
	const lines = module.split('\n');
	for (const [n, line] of lines.entries()) {
		const control = CONTROL.exec(line)?.[0];
		if (control !== undefined)
			return no(
				n,
				`a control character (U+${control.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}): a module holds none but tabs and line feeds`
			);
	}
	const first = Math.max(
		lines.findIndex((l) => !BLANK.test(l)),
		0
	);
	const last = Math.max(
		lines.findLastIndex((l) => !BLANK.test(l)),
		0
	);
	if (!MODULE_HEADER.test(lines[first]!))
		return no(
			first,
			'the first line is no module header (---- MODULE Name ----): no words go before it'
		);
	if (!MODULE_END.test(lines[last]!))
		return no(last, 'the last line is no module end (====): no words go after it');
	const code: string[] = [];
	const plain: string[] = [];
	for (let n = first + 1; n < last; n++) {
		const line = lines[n]!;
		const code_line: string[] = [];
		const plain_line: string[] = [];
		for (let i = 0; i < line.length; i++) {
			const c = line[i]!;
			if (c === '"') {
				const from = i++;
				for (; i < line.length && line[i] !== '"'; i++)
					if (line[i] === '\\' || line[i]! > '\x7f')
						return no(n, 'a string with a \\ or a letter past ASCII in it: write it without');
				if (i === line.length) return no(n, 'a string that does not end on its line');
				code_line.push(line.slice(from, i + 1));
				plain_line.push('""');
				continue;
			}
			if (c > '\x7f') return no(n, `${c} outside a comment: code is written in ASCII`);
			if (line.startsWith('\\*', i)) {
				if (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t') break;
				return no(n, 'a comment right after code (\\*): put a space before it');
			}
			if (line.startsWith('(*', i) || line.startsWith('*)', i))
				return no(n, 'a block comment, (* or *): write each comment line with \\*');
			if (line.startsWith('----', i) || line.startsWith('====', i))
				return no(n, `${line.slice(i, i + 4)} inside the module: it holds no other module or end`);
			code_line.push(c);
			plain_line.push(c);
		}
		code.push(code_line.join(''));
		plain.push(plain_line.join(''));
	}
	const wrong = misplaced(plain);
	if (wrong !== null) return no(first + 1 + wrong.line, wrong.what);
	return { ok: true, code: code.join('\n'), plain: plain.join('\n') };
}

/** The first definition, unit, `LET` or `IN` among a module's plain lines that is not where
 *  `definitions` looks for one, or null. */
function misplaced(lines: readonly string[]): { line: number; what: string } | null {
	const text = lines.join('\n');
	let n = 0;
	let start = 0;
	let depth = 0;
	let opened = 0;
	for (const mark of text.matchAll(MARKS)) {
		while (start + lines[n]!.length < mark.index) start += lines[n++]!.length + 1;
		const column = mark.index - start;
		const { def, field, scope, unit } = mark.groups!;
		const word = mark[0];
		const no = (what: string) => ({ line: n, what });
		if (def !== undefined) {
			const heads = HEAD.exec(lines[n]!)?.[0].length === column + word.length;
			if (heads && depth > 0)
				return no('a definition at the start of a line, == inside LET .. IN: indent it');
			if (!heads && depth === 0)
				return no(
					'== of no definition that starts its line (its name, its parameters and == at the start of one line, one to a line)'
				);
		} else if (field !== undefined)
			return no(`${word} as the name of a field: it reads as the start or end of a scope`);
		else if (scope === 'LET') {
			if (depth++ === 0) opened = n;
		} else if (scope === 'IN') {
			if (--depth < 0) return no('IN with no LET before it');
		} else if (unit !== undefined) {
			if (column > 0 || depth > 0) return no(`${word} that does not start a line of the module`);
		} else {
			const starts_line = /^(?:LOCAL[ \t]+)?$/.test(lines[n]!.slice(0, column));
			const is_body = text.slice(0, mark.index).trimEnd().endsWith('==');
			if (starts_line === is_body || (starts_line && depth > 0))
				return no(
					'INSTANCE that is no body of a definition (right after its ==, never at the start of a line) and starts no line of the module'
				);
		}
	}
	return depth > 0 ? { line: opened, what: 'LET with no IN after it' } : null;
}

/** `text` with every string empty. */
const without_strings = (text: string): string => text.replace(/"[^"]*"/g, '""');

/** The temporal operator a definition's body states that its kind may not (a liveness property's
 *  `~>` once, an action property's `[][A]_vars` once, and nothing else), or null. A `[]` after a
 *  `CASE` is one of its arms. */
function shape(body: string, kind: 'liveness' | 'property' | 'none'): string | null {
	if (/(?<!<)<>(?!>)/.test(body)) return '<> (eventually)';
	let actions = 0;
	for (const box of body.matchAll(/\[\](\s*\[)?/g)) {
		if (box[1] !== undefined) actions++;
		else if (!/\bCASE\b/.test(body.slice(0, box.index)))
			return '[] (always) outside an action property';
	}
	if (actions > 0 && kind !== 'property') return '[][...]_vars outside an action property';
	if (actions > 1) return '[][...]_vars more than once';
	const leads = body.match(/~>/g)?.length ?? 0;
	if (leads > 0 && kind !== 'liveness') return '~> outside a liveness property';
	if (leads > 1) return '~> more than once';
	return null;
}

/** Why `m` is refused for a temporal formula outside the shapes the run checks, or null. The run
 *  says what is checked over time: a liveness property states `~>` once, an action property
 *  `[][A]_vars` once, and every definition either reads states nothing temporal; every other
 *  module the run reads (past the generated machines, as written) states nothing temporal at all.
 *  So no property holds only where an antecedent of its own does (`[]<>Taken => ...`, fairness of
 *  its own), and no behavior the run checks is left out of one. */
function temporal(m: Model, modules: Modules): string | null {
	const wrong = (name: string, def: string, what: string) =>
		`${m.name}: ${name}.tla, in ${def}, states ${what}: a property's temporal shape is the run's, P ~> Q once in a liveness property and [][A]_vars once in an action property, so no property brings fairness of its own or holds only of some behaviors`;
	const defs = new Map<string, { readonly module: string; readonly body: string }>();
	for (const name of read_by(m, modules)) {
		if (GENERATED.get(name) === modules[name]!.text) continue;
		for (const [def, body] of definitions(modules[name]!.plain)) {
			if (name !== m.name) {
				const what = shape(body, 'none');
				if (what !== null) return wrong(name, def, what);
			}
			if (!defs.has(def)) defs.set(def, { module: name, body });
		}
	}
	for (const [kind, listed] of [
		['liveness', m.liveness],
		['property', m.properties],
		['none', m.invariants]
	] as const)
		for (const p of listed) {
			const seen = new Set<string>();
			const next = [p];
			for (let d = next.shift(); d !== undefined; d = next.shift()) {
				const at = defs.get(d);
				if (at === undefined || seen.has(d)) continue;
				seen.add(d);
				const what = shape(at.body, d === p ? kind : 'none');
				if (what !== null) return wrong(at.module, d, what);
				for (const id of at.body.matchAll(/(?<![.!\w])[A-Za-z_]\w*/g)) next.push(id[0]);
			}
		}
	return null;
}

/** A definition, as the module that defines it gives it. */
interface Def {
	readonly module: string;
	readonly name: string;
	readonly body: string;
}

/** The definitions `name`'s text can name: its own, then those of each module it extends, on
 *  down (the first of a name wins), each kept with the module that defines it. */
function scope_of(name: string, modules: Modules): ReadonlyMap<string, Def> {
	const scope = new Map<string, Def>();
	const seen = new Set<string>();
	const next = [name];
	for (let at = next.shift(); at !== undefined; at = next.shift()) {
		if (modules[at] === undefined || seen.has(at)) continue;
		seen.add(at);
		const text = modules[at].plain;
		for (const [def, body] of definitions(text))
			if (!scope.has(def)) scope.set(def, { module: at, name: def, body });
		for (const e of text.matchAll(/^EXTENDS\s+(\w+(?:\s*,\s*\w+)*)/gm))
			for (const n of e[1]!.split(',')) next.push(n.trim());
	}
	return scope;
}

/** The module a definition stands for when its body is `INSTANCE M`, or null. */
const instance_of = (def: Def): string | null => /^\s*INSTANCE\s+(\w+)/.exec(def.body)?.[1] ?? null;

/** Every definition `def` of `module` reads, through every definition it names, on down, each
 *  name read in the module that defines the body naming it, and `I!Op` in the module `I` stands
 *  for: by meaning, across the design, the modules it extends and the promises it instances. Each
 *  with the definition that named it first. */
function reads_from(modules: Modules, module: string, def: string): Map<Def, string> {
	const scopes = new Map<string, ReadonlyMap<string, Def>>();
	const scope = (name: string) => {
		let s = scopes.get(name);
		if (s === undefined) scopes.set(name, (s = scope_of(name, modules)));
		return s;
	};
	const read = new Map<Def, string>();
	const next: [string, string, string][] = [[module, def, def]];
	for (let at = next.shift(); at !== undefined; at = next.shift()) {
		const [where, name, by] = at;
		const found = scope(where).get(name);
		if (found === undefined || read.has(found)) continue;
		read.set(found, by);
		for (const id of found.body.matchAll(/(?<![.!\w])([A-Za-z_]\w*)(?:!([A-Za-z_]\w*))?/g)) {
			if (id[2] === undefined) {
				next.push([found.module, id[1]!, found.name]);
				continue;
			}
			const inst = scope(found.module).get(id[1]!);
			const target = inst === undefined ? null : instance_of(inst);
			if (target !== null) next.push([target, id[2], found.name]);
		}
	}
	return read;
}

/** Why `m` is refused for a property that reads a planted bug, or null: a property, or any
 *  definition it reads on down, asks `Bug`. A planted bug changes a step of the design; a
 *  property that asks one holds of nothing in the design's own run, and checks only the runs that
 *  plant it, so the design could break it unseen. */
function planted_in_property(m: Model, modules: Modules): string | null {
	for (const p of [...m.invariants, ...m.properties, ...m.liveness])
		for (const [def, by] of reads_from(modules, m.name, p))
			if (def.module === PLANTED && def.name === 'Bug')
				return `${m.name}: ${p} reads Bug${by === p ? '' : `, through ${by}`}: a planted bug changes a step of the design, never what a property checks, so no bug can switch off the property that would catch it, or the design break it unseen`;
	return null;
}

/** Why `m` is refused for a promise it leaves partly unchecked, or null: an operator a promise
 *  its design instances defines (each one a property the docs promise) that no property the model
 *  lists reads, through any definition on down, and its model does not waive by name with a
 *  reason (`unread`); or a waiver of one that is read, or of no such operator. So a model cannot
 *  drop a promised property together with the bug planted for it. */
function promise_unread(m: Model, modules: Modules): string | null {
	const promised: string[] = [];
	for (const def of scope_of(m.name, modules).values()) {
		const promise = instance_of(def);
		if (def.module !== m.name || promise === null || GENERATED.has(promise)) continue;
		for (const op of definitions(modules[promise]?.plain ?? '').keys())
			promised.push(`${promise}!${op}`);
	}
	const read = new Set<string>();
	for (const p of [...m.invariants, ...m.properties, ...m.liveness])
		for (const def of reads_from(modules, m.name, p).keys()) read.add(`${def.module}!${def.name}`);
	const waived = m.unread ?? {};
	const dropped = promised.filter((op) => !read.has(op) && waived[op] === undefined);
	if (dropped.length > 0)
		return `${m.name}: no property it lists reads ${dropped.join(', ')}, and its model does not waive ${dropped.length === 1 ? 'it' : 'them'} (unread): every property a promise states is checked, or left out by name with a reason, so no model drops one together with its planted bug`;
	for (const op of Object.keys(waived))
		if (!promised.includes(op))
			return `${m.name}: unread waives ${op}, which is no operator of a promise its design instances`;
		else if (read.has(op))
			return `${m.name}: unread waives ${op}, which a property it lists reads: a waiver names only what is left out`;
	return null;
}

/** `text` from `at` on, up to where its expression ends: a connective, a keyword that ends an
 *  operand, or a bracket it did not open. */
function operand_from(text: string, at: number): string {
	let depth = 0;
	for (let i = at; i < text.length; i++) {
		const c = text[i]!;
		if ('([{'.includes(c) || text.startsWith('<<', i)) depth++;
		else if (')]}'.includes(c) || text.startsWith('>>', i)) {
			if (depth === 0) return text.slice(at, i);
			depth--;
		} else if (
			depth === 0 &&
			(/^(?:\/\\|\\\/|=>|<=>|~>|->|\[\]|,|:|\n)/.test(text.slice(i)) ||
				(!/\w/.test(text[i - 1] ?? '') && /^(?:THEN|ELSE|IN)\b/.test(text.slice(i))))
		)
			return text.slice(at, i);
		if (text.startsWith('<<', i) || text.startsWith('>>', i)) i++;
	}
	return text.slice(at);
}

/** `text` before `at`, back to where its expression starts (as `operand_from`, read backwards). */
function operand_to(text: string, at: number): string {
	let depth = 0;
	for (let i = at - 1; i >= 0; i--) {
		const c = text[i]!;
		if (')]}'.includes(c) || text.startsWith('>>', i - 1)) depth++;
		else if ('([{'.includes(c) || text.startsWith('<<', i - 1)) {
			if (depth === 0) return text.slice(i + 1, at);
			depth--;
		} else if (
			depth === 0 &&
			/(?:\/\\|\\\/|=>|<=>|~>|->|\[\]|,|:|\n|\bTHEN|\bELSE|\bIN|\bIF|\bCASE|==)$/.test(
				text.slice(0, i + 1)
			)
		)
			return text.slice(i + 1, at);
		if (text.startsWith('<<', i - 1) || text.startsWith('>>', i - 1)) i--;
	}
	return text.slice(0, at);
}

/** Where the bracket `text` opens at `at` closes, or -1. */
function closes(text: string, at: number): number {
	let depth = 0;
	for (let i = at; i < text.length; i++) {
		if ('([{'.includes(text[i]!)) depth++;
		else if (')]}'.includes(text[i]!) && --depth === 0) return i;
	}
	return -1;
}

const COMPARE = String.raw`(?:=(?![=>])|#|\/=|<=(?!>)|>=|=<|<(?![<=])|>(?!>)|\\in\b|\\notin\b|\\leq\b|\\geq\b|\\subseteq\b)`;
const BINDER = /(?:\\[AE]|\bCHOOSE)\s+(\w+(?:\s*,\s*\w+)*)\s*\\in\b|[{[]\s*(\w+)\s*\\in\b/g;

/** Why `m` is refused for a property that holds of some elements of a set it ranges over and not
 *  the rest, or null: in its body, or in any definition of the design it reads on down that the
 *  design's own `Init` and steps do not (those are how the design runs, so a design that tells its
 *  elements apart there, as Scope's top and child, runs by it), an element it is handed (a bound
 *  name, a parameter) is told apart by a value that reads no state (`f = 1`, `r \in {1}`,
 *  `q # MaxFlights`), or it ranges over a set that reads no state and names some of its elements
 *  (`{1}`, `Flights \ {2}`). A property holds of every element alike; it tells elements apart only
 *  by what the state says of them. This is `one_of`'s rule for every set a property ranges over,
 *  number sets too. */
function narrowed(m: Model, modules: Modules): string | null {
	const names = names_of(m, modules);
	const run_by = (def: string) => reached(names, RUN_BY, new Set([def])).has(def);
	for (const p of [...m.invariants, ...m.properties, ...m.liveness])
		for (const [def, by] of reads_from(modules, m.name, p)) {
			if (def.module !== m.name || run_by(def.name)) continue;
			const where = def.name === p ? '' : `, in ${def.name}${by === p ? '' : ` (through ${by})`}`;
			const params = new RegExp(
				String.raw`^(?:LOCAL\s+)?${def.name}\s*\(((?:[^()]|\([^()]*\))*)\)\s*==`,
				'm'
			).exec(modules[def.module]!.plain);
			const bound = new Set(
				(params?.[1] ?? '')
					.replace(/\([^()]*\)/g, '')
					.split(',')
					.map((x) => x.trim())
					.filter((x) => x !== '')
			);
			for (const b of def.body.matchAll(BINDER)) {
				for (const x of (b[1] ?? b[2]!).split(',')) bound.add(x.trim());
				const set = operand_from(def.body, b.index + b[0].length).trim();
				if (
					reads_of(names, set).size === 0 &&
					(!/[A-Za-z_]/.test(set) || /\\(?:\s|cap\b|intersect\b)|\{(?!\s*\w+\s*\\in\b)/.test(set))
				)
					return `${m.name}: ${p} ranges over ${set}${where}, a set that reads no state and names some of its elements: a property holds of every element of the design's own sets alike`;
			}
			const body = def.body.replace(BINDER, (s) => ' '.repeat(s.length));
			const stateful = new Set([...names.variables, ...bound]);
			for (const x of bound)
				for (const at of body.matchAll(new RegExp(String.raw`(?<![.!\w])${x}(?![\w[.(!'])`, 'g'))) {
					const after = new RegExp(String.raw`^\s*(${COMPARE})\s*`).exec(
						body.slice(at.index + x.length)
					);
					const before = new RegExp(String.raw`(${COMPARE})\s*$`).exec(body.slice(0, at.index));
					const [op, other] =
						after !== null
							? [after[1]!, operand_from(body, at.index + x.length + after[0].length)]
							: before !== null
								? [before[1]!, operand_to(body, before.index)]
								: [null, ''];
					if (op === null || reached(names, other, stateful).size > 0) continue;
					return `${m.name}: ${p} tells ${x} apart from the rest by ${x} ${op} ${other.trim()}${where}: a property holds of every element of a set alike, and tells them apart only by what the state says of them, never by a name or a number`;
				}
		}
	return null;
}

/** Why `m` is refused for a liveness property not of the run's one shape, or null. Past the
 *  elements it ranges over, a liveness property leads from a call of a promise to a call of the
 *  same promise, over the same words: `~P!Op(a) ~> P!Op(a)` (what the promise has not yet given
 *  comes), or `P!From(a) ~> P!To(a)`. So where it leads from is the promise's, written from the
 *  docs, never an antecedent of the model's own that holds only where its planted bug shows. */
function live_shape(m: Model, modules: Modules): string | null {
	const scope = scope_of(m.name, modules);
	const call = (side: string): { inst: string; args: string } | null => {
		let s = side.trim();
		while (s.startsWith('(') && closes(s, 0) === s.length - 1) s = s.slice(1, -1).trim();
		const at = /^~?\s*(\w+)!\w+\(/.exec(s);
		if (at === null || closes(s, at[0].length - 1) !== s.length - 1) return null;
		const inst = scope.get(at[1]!);
		const promise = inst === undefined ? null : instance_of(inst);
		if (promise === null || GENERATED.has(promise)) return null;
		return { inst: at[1]!, args: s.slice(at[0].length, -1).replace(/\s+/g, ' ').trim() };
	};
	const raw = definitions(modules[m.name]?.code ?? '');
	for (const p of m.liveness) {
		const body = raw.get(p)?.trim() ?? '';
		const prefix = /^(?:\\A\s+\w+(?:\s*,\s*\w+)*\s*\\in\s+\w+\s*:\s*)*/.exec(body)![0];
		const [from, to, ...more] = body.slice(prefix.length).split('~>');
		const a = from === undefined ? null : call(from);
		const b = to === undefined ? null : call(to);
		if (more.length > 0 || a === null || b === null || a.inst !== b.inst || a.args !== b.args)
			return `${m.name}: ${p} leads from ${(from ?? body).trim().replace(/\s+/g, ' ')}, which is no call of the promise it leads to, over the same words: a liveness property is ~P!Op(a) ~> P!Op(a), or P!From(a) ~> P!To(a), past the elements it ranges over, so where it leads from is the promise's, never narrowed to where a planted bug shows`;
	}
	return null;
}

/** Why a model's run is refused, or null: a module it reads states fairness or reads `ENABLED`,
 *  reads `Bugs`, or reads `Bug` other than as `Bug("name")` (so each run plants only the bugs it
 *  names); or its design, or a module it extends, defines what the run builds (the checker would
 *  take either definition without a word). */
function refused(
	m: Model,
	modules: Modules,
	least: Readonly<Record<string, Readonly<Record<string, Least>>>>
): string | null {
	for (const name of read_by(m, modules)) {
		const text = modules[name]!.plain;
		const fair = FAIRNESS.exec(text);
		if (fair !== null)
			return `${m.name}: ${name}.tla states fairness itself (${fair[0]}...): the run builds it, weak fairness on each OwedBy(o) and nothing else, so it is only ever on what the design owes`;
		if (ENABLED.test(text))
			return `${m.name}: ${name}.tla reads ENABLED: only the run reads what is enabled, so Busy or a property written from it says nothing of its own; write it from the state`;
		if (name === PLANTED) continue;
		if (BUGS.test(text))
			return `${m.name}: ${name}.tla reads Bugs: only ${PLANTED}.tla reads which bugs a run plants; a design asks Bug("name") of one of its planted bugs`;
		for (const [read] of modules[name]!.code.matchAll(BUG))
			if (!read.startsWith('"') && !BY_NAME.test(read))
				return `${m.name}: ${name}.tla reads Bug other than as Bug("name") (${read}): a design asks Bug("name") of one of its planted bugs, by name`;
	}
	const steps = steps_of(m, modules);
	if (typeof steps === 'string') return steps;
	const one =
		one_of(m, modules, least) ??
		temporal(m, modules) ??
		live_shape(m, modules) ??
		narrowed(m, modules) ??
		planted_in_property(m, modules) ??
		promise_unread(m, modules);
	if (one !== null) return one;
	const built = [...root_of(m, true).text.matchAll(/^(\w+)(?:\([^)]*\))? ==/gm)].map((d) => d[1]!);
	for (const name of read_by(m, modules, true)) {
		const defined = defines(modules[name]!.plain, built);
		if (defined !== null)
			return `${m.name}: ${name}.tla defines ${defined} itself: the run builds Owed, Rests, Next and Spec from App, Owers, OwedBy and Busy, and every rule it holds the design to`;
	}
	return null;
}

/** The root module of a run: the design (read over its machine, if it has one), the `Owed`,
 *  `Rests`, `Next` and `Spec` built from it, and `HELD`; and, for a run of its initial states
 *  alone (`from_init`), the design with no bug planted, whose `Init` each planted run must keep. */
export function root_of(
	m: Model,
	from_init: boolean,
	app_code: Readonly<Record<string, AppCode>> = APP_CODE,
	steps = ''
): { name: string; text: string } {
	const over =
		m.over === undefined
			? ''
			: dedent`
					M == INSTANCE ${m.over}
					MStates == M!States
					MInitial == M!Initial
					MSteps(s) == M!Steps[s]
				`;
	const fair_only = Object.entries(m.fair_only_on ?? {})
		.map(
			([p, set]) => dedent`
				Spec_${p} == Init /\\ [][Next]_vars /\\ \\A o \\in ${set} : WF_vars(OwedBy(o))
				FairOnlyOnWhatIsOwed_${p} == ${set} \\subseteq Owers
				FairOnlyOnAPart_${p} == ${set} # Owers
				${ENDS}_${p} == \\A o \\in ${set} : Busy(o) ~> ~Busy(o)
			`
		)
		.join('\n');
	const code = app_code[m.name];
	const may = m.app_calls === undefined || code === undefined ? '' : app_may(m.app_calls, code);
	const init = from_init
		? dedent`
				${STARTS} == NoBug!Init
				${INIT_ONLY} == Init /\\ [][FALSE]_vars
			`
		: '';
	const name = `Run_${m.name}`;
	const text = dedent`
		---- MODULE ${name} ----
		EXTENDS ${m.name}
		${over}
		${fair_only}
		Owed == \\E o \\in Owers : OwedBy(o)
		Rests == ~(\\E o \\in Owers : Busy(o)) /\\ UNCHANGED vars
		Next == App \\/ Owed \\/ Rests
		Spec == Init /\\ [][Next]_vars /\\ \\A o \\in Owers : WF_vars(OwedBy(o))
		${STUCK} == ENABLED <<Owed>>_vars \\/ ENABLED Rests
		BusyWhileOwed == \\A o \\in Owers : ENABLED <<OwedBy(o)>>_vars => Busy(o)
		OnlyTheAppStartsWork == [][Owed => \\A o \\in Owers : (Busy(o))' => Busy(o)]_vars
		${ENDS} == \\A o \\in Owers : Busy(o) ~> ~Busy(o)
		OwesSomething == Owers # {}
		OwesNothing == Owers = {}
		${may}
		${from_init || steps !== '' ? `LOCAL INSTANCE TLC\nNoBug == INSTANCE ${m.name} WITH Bugs <- {}` : ''}
		${init}
		${steps}
		====
	`;
	return { name, text: `${text}\n` };
}

/** One step of a design, as its `App` or `OwedBy` names it: a call of one of its definitions (or,
 *  for a step written in place, the expression itself), reached through what `App` or `OwedBy`
 *  ranges over (`\E x \in S`) and the guards on the way that read no state (`o[1] = "fetch"`): its
 *  frame. A guard on the way that reads state (`checks[r] > 0`) is part of the step (`when`). A
 *  step is told apart by its call's arguments: `Lands(o[2], outcome)` at `<<1, "failed">>`. */
export interface Step {
	readonly owed: boolean;
	/** The call as written. */
	readonly call: string;
	/** Its definition's name, or null for a step written in place. */
	readonly name: string | null;
	/** Its arguments as written, empty for none. */
	readonly args: string;
	readonly frame: ReadonlyArray<readonly ['bind' | 'guard', string]>;
	readonly when: readonly string[];
}

/** Where in `text` each top-level `sep` (`\/` or `/\`) starts, outside brackets and strings, up to
 *  the first `\E`, `\A`, `IF`, `LET` or `CASE` at the top level, whose scope runs to the end. */
function top_level(text: string, sep: string): number[] {
	const at: number[] = [];
	let depth = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i]!;
		if (c === '"') {
			const end = text.indexOf('"', i + 1);
			if (end < 0) break;
			i = end;
		} else if ('([{'.includes(c) || text.startsWith('<<', i)) {
			depth++;
			if (c === '<') i++;
		} else if (')]}'.includes(c) || text.startsWith('>>', i)) {
			depth--;
			if (c === '>') i++;
		} else if (depth === 0) {
			if (text.startsWith(sep, i)) at.push(i++);
			else if (
				!/\w/.test(text[i - 1] ?? '') &&
				/^(?:\\[EA]\s|(?:IF|LET|CASE)\b)/.test(text.slice(i))
			)
				break;
		}
	}
	return at;
}

/** `text` cut at each of `at`, each cut dropping the two characters there. */
const cut = (text: string, at: readonly number[]): string[] =>
	[0, ...at.map((a) => a + 2)].map((from, k) => text.slice(from, at[k] ?? text.length));

/** `text`, trimmed, without the brackets around all of it. */
function unwrapped(text: string): string {
	let t = text.trim();
	while (t.startsWith('(') && closes(t, 0) === t.length - 1) t = t.slice(1, -1).trim();
	return t;
}

/** `IF c THEN a ELSE b`'s three parts, or null: the `THEN` and `ELSE` of its own `IF`, past any
 *  `IF` nested in it. */
function if_parts(t: string): [string, string, string] | null {
	if (!/^IF\b/.test(t)) return null;
	let open = 0;
	let then = -1;
	for (const w of t.matchAll(/\b(IF|THEN|ELSE)\b/g)) {
		if (w[1] === 'IF') open++;
		else if (w[1] === 'THEN' && open === 1 && then < 0) then = w.index;
		else if (w[1] === 'ELSE' && --open === 0)
			return [t.slice(2, then), t.slice(then + 4, w.index), t.slice(w.index + 4)];
	}
	return null;
}

/** A definition's body is a disjunction of steps: a list of `\/`, or `\/` at its top level. */
function disjunction(body: string): boolean {
	const t = body.trimStart();
	if (t.startsWith('\\/')) return true;
	if (t.startsWith('/\\')) return false;
	return top_level(unwrapped(t), '\\/').length > 0;
}

/** Each step `App` and `OwedBy` name, or why they cannot be read as steps. A guard, a range or an
 *  argument on the way to a step that reads `Bug` is refused: a planted bug is read inside a step,
 *  so the design with no bug planted can be asked the same step from the same state. */
export function steps_of(m: Model, modules: Modules): Step[] | string {
	const names = names_of(m, modules);
	const own = definitions(modules[m.name]?.code ?? '');
	const out: Step[] = [];
	const bug = new Set(['Bug']);
	const reads_bug = (text: string) => reached(names, text, bug).size > 0;
	const reads_state = (text: string) => reads_of(names, text).size > 0;
	const said = (text: string) => text.replace(/\s+/g, ' ').trim();
	const read = (def: string, owed: boolean, body: string, frame: Step['frame']): string | null => {
		const outside = (written: string) =>
			`${m.name}: ${def} reads Bug outside the steps it names (${said(written)}): a planted bug is read inside a step, so the design with no bug planted can be asked the same step from the same state`;
		const walk = (
			expr: string,
			frame: Step['frame'],
			when: readonly string[],
			written: string,
			depth: number
		): string | null => {
			if (depth > 32) return `${m.name}: ${def} names steps too deep to read (${said(written)})`;
			const lines = expr.split('\n');
			const first = lines.findIndex((l) => l.trim() !== '');
			if (first < 0) return `${m.name}: ${def} names an empty step (${said(written)})`;
			const col = lines[first]!.search(/\S/);
			const bullet = ['\\/', '/\\'].find((b) => lines[first]!.startsWith(b, col));
			let items: string[];
			let junction = bullet;
			if (bullet !== undefined) {
				const parts: string[][] = [];
				for (const line of lines.slice(first))
					if (line.search(/\S/) === col && line.startsWith(bullet, col))
						parts.push([' '.repeat(col + 2) + line.slice(col + 2)]);
					else parts.at(-1)!.push(line);
				items = parts.map((p) => p.join('\n'));
			} else {
				const t = unwrapped(expr);
				if (/^\\E\s/.test(t)) {
					let open = 0;
					let colon = -1;
					for (let i = 2; i < t.length && colon < 0; i++)
						if ('([{'.includes(t[i]!)) open++;
						else if (')]}'.includes(t[i]!)) open--;
						else if (t[i] === ':' && open === 0) colon = i;
					if (colon < 0) return `${m.name}: ${def} names a step it cannot read (${said(t)})`;
					const bind = t.slice(2, colon).trim();
					if (reads_bug(bind)) return outside(written);
					if (reads_state(bind))
						return `${m.name}: ${def} ranges over a set that reads state, outside the steps it names (${said(written)}): a step is told apart by values the state does not change, so the run can say at which it is never taken`;
					return walk(t.slice(colon + 1), [...frame, ['bind', bind]], when, written, depth + 1);
				}
				const branch = if_parts(t);
				if (branch !== null) {
					const c = unwrapped(branch[0]);
					if (reads_bug(c)) return outside(written);
					const on = reads_state(c);
					const side = (g: string, body: string) =>
						walk(
							body,
							on ? frame : [...frame, ['guard', g]],
							on ? [...when, g] : when,
							written,
							depth + 1
						);
					return side(c, branch[1]) ?? side(`~(${c})`, branch[2]);
				}
				const ors = top_level(t, '\\/');
				const ands = ors.length > 0 ? [] : top_level(t, '/\\');
				junction = ors.length > 0 ? '\\/' : ands.length > 0 ? '/\\' : undefined;
				items = junction === undefined ? [t] : cut(t, junction === '\\/' ? ors : ands);
			}
			if (junction === '\\/') {
				for (const item of items) {
					const why = walk(item, frame, when, item, depth + 1);
					if (why !== null) return why;
				}
				return null;
			}
			if (junction === '/\\') {
				const guards = items.slice(0, -1).map(unwrapped);
				if (guards.some(reads_bug)) return outside(written);
				return walk(
					items.at(-1)!,
					[...frame, ...guards.filter((g) => !reads_state(g)).map((g) => ['guard', g] as const)],
					[...when, ...guards.filter(reads_state)],
					written,
					depth + 1
				);
			}
			const t = unwrapped(items[0]!);
			const call = /^([A-Za-z_]\w*)\s*(?:\(([\s\S]*)\))?$/.exec(t);
			const name = call === null ? null : call[1]!;
			const args = call?.[2] ?? '';
			if (name !== null && args !== '' && closes(t, t.indexOf('(')) !== t.length - 1)
				return `${m.name}: ${def} names a step it cannot read (${said(t)})`;
			if (name !== null && args === '' && own.has(name) && disjunction(own.get(name)!))
				return walk(own.get(name)!, frame, when, written, depth + 1);
			const defined = name !== null && names.defs.has(name);
			if ((defined ? args : t) !== '' && reads_bug(defined ? args : t)) return outside(written);
			out.push({
				owed,
				call: said(t),
				name: defined ? name : null,
				args: defined ? said(args) : '',
				frame,
				when
			});
			return null;
		};
		return walk(body, frame, [], body, 0);
	};
	const app = own.get('App');
	const owed_by = /^OwedBy\((\w+)\)\s*==/m.exec(modules[m.name]?.plain ?? '');
	const owed = owed_by === null ? undefined : own.get('OwedBy');
	if (app === undefined || owed === undefined || owed_by === null)
		return `${m.name}: ${m.name}.tla defines no App or no OwedBy(o) of its own: the run reads each step of the design from them`;
	return (
		read('App', false, app, []) ??
		read('OwedBy', true, owed, [['bind', `${owed_by[1]} \\in Owers`]]) ??
		out
	);
}

/** `inner`, inside each range and guard of `frame`, in order. */
const framed = (frame: Step['frame'], inner: string): string =>
	frame.reduceRight(
		(text, [kind, part]) => (kind === 'bind' ? `\\A ${part} : ${text}` : `(${part}) => ${text}`),
		inner
	);

/** What is enabled of step `s`, of the design or of `instance` (the design with a bug planted): an
 *  owed step that changes the state, an app step (a call, which the design may take as one that does
 *  nothing) that can be taken. */
function enabled(s: Step, instance?: string): string {
	const call = instance !== undefined && s.name !== null ? `${instance}!${s.call}` : s.call;
	const action = [...s.when.map((w) => `(${w})`), call].join(' /\\ ');
	return s.owed ? `(ENABLED <<${action}>>_vars)` : `(ENABLED (${action}))`;
}

/** `s`'s place among `steps` and its arguments, as the run prints them. */
const key_of = (steps: readonly Step[], s: Step): string =>
	`<<${steps.indexOf(s)}, <<${s.args}>>>>`;

/** The design with the bug `bug` planted alone, as the run instances it. */
const planted_as = (bug: string): string => `Planted_${bug}`;

/** What the run checks of the steps a design names (`Step`), as TLA+, each printing what it finds:
 *
 *  - `StepsThere`: each step at each value, from the design's initial states (its frame reads no
 *    state, so each one's values are there);
 *  - `StepsTaken`: each one where it is enabled, in the design's own run: each must be somewhere
 *    (`never_taken`);
 *  - `BugAddsNoStep`: each one, with each planted bug it reads, where the design with that bug
 *    planted can take it changing the state and the design cannot (`bug_adds_step`), in every state
 *    of the design's own run. A planted run starts in the design's states, so the first step it
 *    takes that the design cannot is found there: a planted bug changes what a step does, or takes
 *    a step away, never lets one be taken where the design cannot. */
function steps_text(m: Model, modules: Modules, steps: readonly Step[]): string {
	const names = names_of(m, modules);
	const all = (of: readonly Step[], inner: (s: Step) => string) =>
		of.length === 0 ? 'TRUE' : of.map((s) => `(${framed(s.frame, inner(s))})`).join(' /\\ ');
	const lines = [
		`${STEPS_THERE} == ${all(steps, (s) => `PrintT(${key_of(steps, s)})`)}`,
		`${STEPS_TAKEN} == ${all(steps, (s) => `(${enabled(s)} => PrintT(${key_of(steps, s)}))`)}`
	];
	const reading = new Map<Step, string[]>();
	for (const b of m.bugs) {
		const read = steps_reading(names, steps, b.name);
		if (read.length === 0) continue;
		lines.push(`${planted_as(b.name)} == INSTANCE ${m.name} WITH Bugs <- {"${b.name}"}`);
		for (const s of read) reading.set(s, [...(reading.get(s) ?? []), b.name]);
	}
	// Each step once, the design's own first: where it can be taken (most states), no planted one
	// is evaluated.
	const bugged = (s: Step, bug: string) =>
		`(${enabled({ ...s, owed: true }, planted_as(bug))} => PrintT(<<${steps.indexOf(s)}, <<${s.args}>>, "${bug}">>))`;
	lines.push(
		`${BUG_STEPS} == ${all(
			steps.filter((s) => reading.has(s)),
			(s) =>
				`(~${enabled(s)} => (${reading
					.get(s)!
					.map((bug) => bugged(s, bug))
					.join(' /\\ ')}))`
		)}`
	);
	return lines.join('\n');
}

/** The steps of `steps` that read the planted bug `bug`, through any definition on down. */
const steps_reading = (names: Names, steps: readonly Step[], bug: string): Step[] =>
	steps.filter(
		(s) =>
			s.name !== null &&
			[...bodies_from(names, s.name)].some((text) => text.includes(`Bug("${bug}")`))
	);

/** A step as the run printed it (`key_of`): the step, and where it is, when it has arguments. */
function printed_step(steps: readonly Step[], line: string): string {
	const at = /^<<(\d+), <<([\s\S]*)>>>>$/.exec(line.trim());
	const s = at === null ? undefined : steps[Number(at[1])];
	if (s === undefined || at === null) return line;
	return at[2] === '' ? s.call : `${s.call} at <<${at[2]}>>`;
}

/** The definitions `expr` reads, on down, each one's body as written. */
function bodies_from({ defs }: Names, expr: string): Set<string> {
	const out = new Set<string>();
	const seen = new Set<string>();
	const walk = (text: string) => {
		for (const at of without_strings(text).matchAll(/(?<![!\w])(?<!(?<!\.)\.)[A-Za-z_]\w*/g))
			if (defs.has(at[0]) && !seen.has(at[0])) {
				seen.add(at[0]);
				out.add(defs.get(at[0])!);
				walk(defs.get(at[0])!);
			}
	};
	walk(expr);
	return out;
}

/** Each move `APP_CODE` lists, and `throw` and `return`. Wherever the app acts (`AppMayAct`:
 *  inside app code, where any step of the app can be taken, or where nothing is busy) and a move can
 *  start, the app's own step takes it, with the effect the run gives it and while the same app code
 *  is still running, exactly where the model's limit holds (`AppMay_<move>`): one rule for what
 *  the design lets the app do and for what a limit refuses. Throwing and returning, with theirs, in
 *  every state inside. Each kind of app code is reached (`NeverInAppCode_<kind>`, must fail); and
 *  each move can start in each kind (`AppMayReach_<move>_<kind>`, must fail). */
function app_may(calls: AppCalls, code: AppCode): string {
	const kind_is = (k: string) => `AppKind = "${k}"`;
	return [
		`AppRegions == DOMAIN ${calls.page}`,
		`AppOnPage(r) == ${calls.page}[r] = "${code.states.on_page}"`,
		`AppArmed(r) == ${calls.wake}[r] = "${code.states.armed}"`,
		`AppWaking(r) == ${calls.wake}[r] = "${code.states.waking}"`,
		`AppRunning == ${calls.call}`,
		`AppKind == ${calls.call}.${code.call.kind}`,
		`AppInside == AppKind # "${code.call.idle}"`,
		`AppSite == [f \\in DOMAIN ${calls.call} \\ {"${code.call.attempt}"} |-> ${calls.call}[f]]`,
		`AppFailed == ${calls.failed}`,
		`AppMayAct == AppInside \\/ ENABLED <<App>>_vars \\/ ~(\\E o \\in Owers : Busy(o))`,
		...code.moves.flatMap((move) => [
			`AppWhen_${move}(r) == ${APP_MOVES[move]!.from} /\\ (${calls.limits?.[move] ?? 'TRUE'})`,
			`${APP_MAY}${move} == \\A r \\in AppRegions : (AppMayAct /\\ ${APP_MOVES[move]!.from}) => (AppWhen_${move}(r) <=> ENABLED <<App /\\ ${APP_MOVES[move]!.to} /\\ AppRunning' = AppRunning>>_vars)`
		]),
		...ANYWHERE.map(
			(move) => `${APP_MAY}${move} == AppInside => ENABLED <<Next /\\ ${ANYWHERE_DOES[move]}>>_vars`
		),
		...code.kinds.map((k) => `${NEVER_IN_APP}${k} == ~(AppInside /\\ ${kind_is(k)})`),
		...code.kinds.flatMap((k) =>
			code.moves.map(
				(move) =>
					`${APP_REACH}${move}_${k} == ~(AppInside /\\ ${kind_is(k)} /\\ \\E r \\in AppRegions : AppWhen_${move}(r))`
			)
		)
	].join('\n');
}

/** Every move the app may take in `code`'s app code: `APP_CODE`'s, then `throw` and `return`. */
const app_moves = (code: AppCode): string[] => [...code.moves, ...ANYWHERE];

/** The configuration of a run: its constants, the planted bugs, its `spec`, and what it checks.
 *  The checker's deadlock check is off: `GoesOnOrRests` is the stricter one. */
export function config(
	m: Model,
	bugs: readonly string[],
	invariants: readonly string[],
	properties: readonly string[],
	spec: string
): string {
	const lines = ['CONSTANTS'];
	for (const [k, v] of Object.entries(m.constants)) lines.push(`    ${k} = ${v}`);
	lines.push(`    Bugs = {${bugs.map((b) => `"${b}"`).join(', ')}}`);
	if (m.over !== undefined)
		lines.push('    States <- MStates', '    Initial <- MInitial', '    Steps <- MSteps');
	lines.push(`SPECIFICATION ${spec}`);
	for (const i of invariants) lines.push(`INVARIANT ${i}`);
	for (const p of properties) lines.push(`PROPERTY ${p}`);
	lines.push('CHECK_DEADLOCK FALSE');
	return `${lines.join('\n')}\n`;
}

/** The spec a liveness property `p` is checked under: `Spec`, or its own when the model checks it
 *  under fairness on only some of what the design owes. */
const spec_for = (m: Model, p: string): string =>
	m.fair_only_on?.[p] === undefined ? 'Spec' : `Spec_${p}`;

function check_model(
	m: Model,
	modules: Modules,
	bugs: readonly string[],
	invariants: readonly string[],
	properties: readonly string[],
	spec = 'Spec',
	app_code: Readonly<Record<string, AppCode>> = APP_CODE,
	print?: (line: string) => void
): Checked {
	const steps = steps_of(m, modules);
	const of_steps = [STEPS_THERE, STEPS_TAKEN, BUG_STEPS].some((i) => invariants.includes(i));
	const root = root_of(
		m,
		spec === INIT_ONLY,
		app_code,
		!of_steps || typeof steps === 'string' ? '' : steps_text(m, modules, steps)
	);
	const cfg = config(m, bugs, invariants, properties, spec);
	const texts = Object.fromEntries(Object.entries(modules).map(([name, { text }]) => [name, text]));
	return run_check(root.name, { ...texts, [root.name]: root.text }, cfg, print);
}

const said = (c: Checked): string =>
	`${c.result.status}${c.result.name === undefined ? '' : ` ${c.result.name}`}${c.result.message === undefined ? '' : `: ${c.result.message}`}`;

/** What a check of the models found. */
export interface Outcome {
	/** Every way a model failed; none when they all hold and every planted bug is caught. */
	readonly failures: readonly string[];
	/** Each caught bug's trace, by file name in `traces/`. */
	readonly traces: ReadonlyMap<string, string>;
	/** One line per model. */
	readonly lines: readonly string[];
	readonly states: number;
	readonly properties: number;
	readonly live: number;
	readonly planted: number;
}

/** The formal area's modules: promises, designs and the generated machines. */
export function formal_modules(): Record<string, string> {
	return read_modules([join(FORMAL, 'promises'), join(FORMAL, 'designs'), MACHINES_DIR]);
}

/** The top-level definitions of a scanned module's text, by name: each one's body (its parameters
 *  too, as written), up to the next definition or unit of the module at the start of a line, or the
 *  module's end. A body's lines may start anywhere, at the start of a line too. */
export function definitions(text: string): Map<string, string> {
	const defs = new Map<string, string>();
	let name: string | null = null;
	let body: string[] = [];
	const done = () => {
		if (name !== null) defs.set(name, body.join('\n'));
	};
	for (const line of text.split('\n')) {
		const head = HEAD.exec(line);
		if (head !== null) {
			done();
			name = head[1]!;
			body = [line.slice(head[0].length)];
		} else if (UNIT.test(line)) {
			done();
			name = null;
		} else if (name !== null) body.push(line);
	}
	done();
	return defs;
}

/** The names of `m`'s design and the modules it extends: its definitions and its variables. */
interface Names {
	readonly defs: ReadonlyMap<string, string>;
	readonly variables: ReadonlySet<string>;
}

function names_of(m: Model, modules: Modules): Names {
	const defs = new Map<string, string>();
	const variables = new Set<string>();
	for (const name of read_by(m, modules, true)) {
		const text = modules[name]!.code;
		for (const [k, v] of definitions(text)) if (!defs.has(k)) defs.set(k, v);
		for (const decl of text.matchAll(/^VARIABLES?\s+(\w+(?:\s*,\s*\w+)*)/gm))
			for (const v of decl[1]!.split(',')) variables.add(v.trim());
	}
	return { defs, variables };
}

/** The variables `expr` reads, through every definition it names, on down: by meaning, so a name
 *  that stands for some state reads it however it is spelled. */
const reads_of = (names: Names, expr: string): Set<string> => reached(names, expr, names.variables);

/** The names of `targets` that `expr` reads, through every definition it names, on down. */
function reached({ defs }: Names, expr: string, targets: ReadonlySet<string>): Set<string> {
	const read = new Set<string>();
	const seen = new Set<string>();
	const walk = (text: string) => {
		for (const at of without_strings(text).matchAll(/(?<![!\w])(?<!(?<!\.)\.)[A-Za-z_]\w*/g)) {
			const id = at[0];
			if (targets.has(id)) read.add(id);
			else if (defs.has(id) && !seen.has(id)) {
				seen.add(id);
				walk(defs.get(id)!);
			}
		}
	};
	walk(expr);
	return read;
}

/** Why `m`'s app code is refused before its design runs, or null: it calls app code `app_code`
 *  lists nothing for, or `app_code` lists app code it does not say it calls, or it leaves out a
 *  move `app_code` lists, or a size is no variable or is the app code running, or a limit reads
 *  a variable that is no size (by meaning, through the design's definitions), or a name of its
 *  own is not one a TLA+ operator can carry. */
function app_code_refused(
	m: Model,
	modules: Modules,
	app_code: Readonly<Record<string, AppCode>>
): string | null {
	const wanted = app_code[m.name];
	if (m.app_calls === undefined)
		return wanted === undefined
			? null
			: `${m.name}: APP_CODE lists the app code it calls (${wanted.kinds.join(', ')}), and its model names none (app_calls): the run checks nothing of it`;
	if (wanted === undefined)
		return `${m.name}: app_calls names app code the design calls, and APP_CODE (run.ts) lists no kinds of app code or moves for it: what the docs let the app do there is listed apart from the model`;
	if (wanted.kinds.length === 0)
		return `${m.name}: APP_CODE lists no kind of app code it calls: the run checks nothing of it`;
	for (const move of wanted.moves)
		if (APP_MOVES[move] === undefined)
			return `${m.name}: APP_CODE lists the move ${move}, and the run gives it no effect (APP_MOVES): a move is checked by what it does, which the run says, never the model`;
	const names = names_of(m, modules);
	const app_state = [
		['the app code running', m.app_calls.call],
		["the app's failures", m.app_calls.failed],
		["each region's place", m.app_calls.page],
		["each region's wake", m.app_calls.wake]
	] as const;
	for (const [holds, variable] of app_state)
		if (!names.variables.has(variable))
			return `${m.name}: app_calls names ${variable} as ${holds}, which is no variable of the design: the run writes where app code runs and where each move can start from the design's own variables, the same for every region and attempt, never from an expression a model could narrow`;
	const state = new Map(app_state.map(([holds, variable]) => [variable, holds]));
	const sizes = new Set(m.app_calls.sizes);
	for (const size of sizes) {
		if (!names.variables.has(size))
			return `${m.name}: app_calls counts ${size} among its sizes, which is no variable of the design`;
		const holds = state.get(size);
		if (holds !== undefined)
			return `${m.name}: app_calls counts ${size} among its sizes, which is ${holds}: a limit that reads it could keep a move from some app code the docs let take it`;
	}
	for (const [move, limit] of Object.entries(m.app_calls.limits ?? {})) {
		if (!wanted.moves.includes(move))
			return `${m.name}: app_calls limits ${move}, which is no move APP_CODE lists for it`;
		const plain = without_strings(limit);
		for (const name of plain.match(/(?<![.!\w])[A-Za-z_]\w*/g) ?? []) {
			const outside = [...reads_of(names, name)].filter((v) => !sizes.has(v));
			if (outside.length > 0)
				return `${m.name}: app_calls limits ${move} by ${name}, which is no size of the model (it reads ${outside.join(', ')}; its sizes are ${[...sizes].join(', ')}): a limit is a bound of the model's sizes, and one that reads other state, the app code running or what tracks it, could keep the move from some app code the docs let take it`;
		}
	}
	for (const name of [
		...wanted.moves,
		...wanted.kinds,
		...Object.values(wanted.call),
		...Object.values(wanted.states)
	])
		if (!/^\w+$/.test(name))
			return `${m.name}: ${name} is no name a TLA+ operator can carry (letters, digits and _ only)`;
	return null;
}

/** Checks `models` over the modules `texts`: each design with no bug, and each planted bug alone, its app
 *  code held to `app_code` and its sizes to `least`. */
export function check_models(
	models: readonly Model[],
	texts: Readonly<Record<string, string>>,
	app_code: Readonly<Record<string, AppCode>> = APP_CODE,
	least: Readonly<Record<string, Readonly<Record<string, Least>>>> = LEAST
): Outcome {
	const scans = new Map<string, Scanned>();
	const failures: string[] = [];
	const traces = new Map<string, string>();
	const lines: string[] = [];
	let states = 0;
	let properties = 0;
	let planted = 0;
	let live = 0;
	for (const m of models) {
		const all = [...m.invariants, ...m.properties, ...m.liveness];
		properties += all.length;
		live += m.liveness.length;
		for (const p of all)
			if (!m.bugs.some((b) => b.breaks === p))
				failures.push(`${m.name}: ${p} has no planted bug, so nothing shows it checks anything`);
		for (const t of m.today)
			if (!m.bugs.some((b) => b.name === t.bug))
				failures.push(`${m.name}: today names ${t.bug}, which is not one of its planted bugs`);
		if (m.rig !== undefined)
			for (const field of ['unseen', 'hidden', 'bug_sizes'] as const)
				for (const bug of Object.keys(m.rig[field] ?? {}))
					if (!m.bugs.some((b) => b.name === bug))
						failures.push(
							`${m.name}: its rig's ${field} names ${bug}, which is not one of its planted bugs`
						);
		const modules = scanned_for(m, texts, scans);
		if (Array.isArray(modules)) {
			failures.push(...modules);
			continue;
		}
		const why = too_small(m, least) ?? size_dodged(m, modules, least) ?? refused(m, modules, least);
		if (why !== null) {
			failures.push(why);
			continue;
		}
		const refused_app = app_code_refused(m, modules, app_code);
		if (refused_app !== null) {
			failures.push(refused_app);
			continue;
		}
		const may =
			m.app_calls === undefined
				? []
				: app_moves(app_code[m.name]!).map((move) => `${APP_MAY}${move}`);
		const owes = m.owes_nothing === undefined;
		const owing = owes ? 'OwesSomething' : 'OwesNothing';
		let progress_only = 0;
		const named = steps_of(m, modules) as Step[];
		const taken = new Set<string>();
		const added = new Set<string>();
		const design = check_model(
			m,
			modules,
			[],
			[owing, ...m.invariants, ...HELD.invariants, ...may, STEPS_TAKEN, BUG_STEPS],
			[...m.properties, ...m.liveness, ...HELD.properties],
			'Spec',
			app_code,
			(line) => (/, "\w+">>$/.test(line.trim()) ? added : taken).add(line.trim())
		);
		states += Math.max(design.result.distinct, 0);
		if (design.result.distinct === 0) {
			failures.push(
				`${m.name}: with no bug planted, the design has no state to start from (0 states): its run checks nothing`
			);
			continue;
		}
		if (design.result.name === owing) {
			failures.push(
				owes
					? `${m.name}: ${m.name}.tla owes nothing (Owers is {}), and its model does not say why (owes_nothing): a design with anything in flight owes that it ends`
					: `${m.name}: its model says it owes nothing (owes_nothing), and ${m.name}.tla's Owers is not {}`
			);
			continue;
		}
		if (design.result.name?.startsWith(APP_MAY)) {
			const move = design.result.name.slice(APP_MAY.length);
			failures.push(
				`${m.name}: the app cannot ${move.replaceAll('_', ' ')} exactly where the docs let it (${design.result.name}): wherever the app acts, in its own code or at the top of a task, it takes each move exactly where the move can start and the model's limit holds, so a design never narrows what the app may do, and a limit refuses a move only once a size the model bounds is spent`
			);
			for (const line of steps(design)) failures.push(`    ${line}`);
		} else if (design.result.status !== 'ok') {
			failures.push(`${m.name}: the design does not hold: ${said(design)}`);
			for (const line of steps(design)) failures.push(`    ${line}`);
		} else {
			if (design.result.distinct !== m.states)
				failures.push(
					`${m.name}: with no bug planted, the design has ${design.result.distinct} states at its sizes, and its model says ${m.states}: what a model checks never shrinks unseen (a size read less one, a bound met early); if the design or its sizes changed on purpose, update states in models.ts and say why`
				);
			for (const line of added) {
				const at = /^<<(\d+), <<([\s\S]*)>>, "(\w+)">>$/.exec(line);
				if (at === null) continue;
				failures.push(
					`${m.name}: ${printed_step(named, `<<${at[1]}, <<${at[2]}>>>>`)} changes the state with planted bug ${at[3]} where the design with no bug planted cannot take it (bug_adds_step): a planted bug changes what a step does, or takes a step away, and never lets one be taken where the design itself cannot, so every way the design goes is in its own run, checked`
				);
			}
			const there = new Set<string>();
			check_model(m, modules, [], [STEPS_THERE], [], INIT_ONLY, app_code, (line) =>
				there.add(line.trim())
			);
			for (const line of there)
				if (!taken.has(line)) {
					const s = named[Number(/^<<(\d+)/.exec(line)?.[1])];
					failures.push(
						`${m.name}: with no bug planted, ${printed_step(named, line)} ${s?.owed === false ? 'can never be taken' : 'never changes the state'} (never_taken): every step App and OwedBy name is taken somewhere in the design's own run, at every value it ranges over, so no step is there only for a planted bug, and every way a step goes is checked`
					);
				}
		}
		if (m.app_calls !== undefined) {
			const calls = m.app_calls;
			for (const k of app_code[m.name]!.kinds) {
				const never = `${NEVER_IN_APP}${k}`;
				const reached = check_model(m, modules, [], [never], [], 'Spec', app_code);
				if (reached.result.name !== never) {
					failures.push(
						`${m.name}: app_calls says the design calls app code (${calls.call}), and no state it reaches is inside its ${k} code (${said(reached)}): every AppMay_ move holds of nothing there`
					);
					continue;
				}
				for (const move of app_code[m.name]!.moves) {
					const reach = `${APP_REACH}${move}_${k}`;
					const found = check_model(m, modules, [], [reach], [], 'Spec', app_code);
					if (found.result.name !== reach)
						failures.push(
							`${m.name}: inside its ${k} code, no state the design reaches lets the app ${move.replaceAll('_', ' ')} (${reach} holds: ${said(found)}): a when that never holds there lets the design pass AppMay_${move} by holding of nothing`
						);
				}
			}
		}
		lines.push(
			`formal: ${m.name}: ${design.result.status}, ${design.result.distinct} states, ${all.length} properties (${Math.round(design.ms)} ms); ${m.rig === undefined ? 'today read by hand, no rig' : 'today held by its rig'}`
		);
		for (const [p, set] of Object.entries(m.fair_only_on ?? {})) {
			if (!m.liveness.includes(p)) {
				failures.push(
					`${m.name}: fair_only_on names ${p}, which is not one of its liveness properties`
				);
				continue;
			}
			const alone = check_model(
				m,
				modules,
				[],
				[`FairOnlyOnWhatIsOwed_${p}`, `FairOnlyOnAPart_${p}`],
				[p, `${ENDS}_${p}`],
				spec_for(m, p)
			);
			if (alone.result.name === `FairOnlyOnAPart_${p}`)
				failures.push(
					`${m.name}: fair_only_on gives ${p} fairness on ${set}, which is all of Owers: its run checks nothing the design's own run does not; name a part of Owers`
				);
			else if (alone.result.name === `FairOnlyOnWhatIsOwed_${p}`)
				failures.push(
					`${m.name}: fair_only_on gives ${p} fairness on ${set}, which is not a part of Owers: fairness is only ever on what the design owes`
				);
			else if (alone.result.status !== 'ok') {
				failures.push(
					`${m.name}: ${p} does not hold under weak fairness on ${set} alone: ${said(alone)}`
				);
				for (const line of steps(alone)) failures.push(`    ${line}`);
			}
		}
		for (const b of m.bugs) {
			planted++;
			if (b.breaks !== DEADLOCK && !all.includes(b.breaks)) {
				failures.push(
					`${m.name}: planted bug ${b.name} names ${b.breaks}, not one of its properties`
				);
				continue;
			}
			const start = check_model(m, modules, [b.name], [STARTS], [], INIT_ONLY);
			if (start.result.status !== 'ok') {
				failures.push(
					start.result.name === STARTS
						? `${m.name}: planted bug ${b.name} starts from a state the design with no bug planted never starts from (${said(start)}): each planted run starts from the design's own initial states`
						: `${m.name}: planted bug ${b.name}: where its run starts could not be checked (${said(start)}): a planted bug changes what a step does, never whether the design can be run`
				);
				continue;
			}
			if (start.result.distinct === 0) {
				failures.push(
					`${m.name}: planted bug ${b.name} leaves the design no state to start from (0 states): its run checks nothing`
				);
				continue;
			}
			const stuck = b.breaks === DEADLOCK;
			const breaks = stuck ? STUCK : b.breaks;
			const inv = stuck || m.invariants.includes(breaks) ? [breaks] : [];
			const prop = inv.length === 0 ? [breaks] : [];
			const run = check_model(m, modules, [b.name], inv, prop, spec_for(m, breaks));
			const caught =
				run.result.status === 'liveness'
					? (run.result.name ?? breaks) === breaks
					: (run.result.status === 'invariant' ||
							run.result.status === 'invariant-init' ||
							run.result.status === 'action-property') &&
						run.result.name === breaks;
			if (!caught) {
				failures.push(
					`${m.name}: planted bug ${b.name} is not caught by ${b.breaks} (${said(run)})`
				);
				continue;
			}
			if (owes && (stuck || m.liveness.includes(b.breaks))) {
				const safe = check_model(
					m,
					modules,
					[b.name],
					[...m.invariants, ...SAFE.invariants],
					[...m.properties, ...SAFE.properties]
				);
				if (safe.result.status === 'ok') {
					progress_only++;
					const ends = m.fair_only_on?.[breaks] === undefined ? ENDS : `${ENDS}_${breaks}`;
					const seen = check_model(m, modules, [b.name], [], [ends], spec_for(m, breaks));
					if (seen.result.status !== 'liveness')
						failures.push(
							`${m.name}: planted bug ${b.name} ${stuck ? 'leaves it stuck' : `breaks ${b.breaks}`} and passes every safety check, yet ${ends} holds (${said(seen)}): Busy is narrower than the work that started, so a stuck state would rest`
						);
				}
			}
			const file = `${m.name}.${b.name}.txt`;
			const today = m.today.find((t) => t.bug === b.name);
			traces.set(
				file,
				[
					`${m.name}, with the planted bug ${b.name}: ${b.what}`,
					`${stuck ? 'It leaves the design stuck.' : `It breaks ${b.breaks}.`}${today === undefined ? '' : ` Main still has this bug: #${today.issue}.`}`,
					'',
					...steps(run),
					''
				].join('\n')
			);
		}
		if (owes && progress_only === 0)
			failures.push(
				`${m.name}: no planted bug leaves it stuck or breaks a liveness property while it passes every safety check, so nothing shows that its Busy is no narrower than the work and that what it owes goes on`
			);
	}
	return { failures, traces, lines, states, properties, live, planted };
}

/** The outcomes of models checked apart, as one check of them all would give them, in the order
 *  given. */
export function merged(outcomes: readonly Outcome[]): Outcome {
	return {
		failures: outcomes.flatMap((o) => o.failures),
		traces: new Map(outcomes.flatMap((o) => [...o.traces])),
		lines: outcomes.flatMap((o) => o.lines),
		states: outcomes.reduce((n, o) => n + o.states, 0),
		properties: outcomes.reduce((n, o) => n + o.properties, 0),
		live: outcomes.reduce((n, o) => n + o.live, 0),
		planted: outcomes.reduce((n, o) => n + o.planted, 0)
	};
}

/** What `error` says, with its stack when it has one. */
export const error_text = (error: unknown): string =>
	error instanceof Error ? (error.stack ?? error.message) : String(error);

/** What a model whose worker gave no outcome adds: one failure, by its name. */
const lost = (name: string, why: string): Outcome => ({
	failures: [`${name}: its worker ${why}`],
	traces: new Map(),
	lines: [],
	states: 0,
	properties: 0,
	live: 0,
	planted: 0
});

/** How long one model's worker may take before its model fails: 15 min. SignedHop, the longest,
 *  takes 238 s on the 4-core CI runner, so this is near four times that, and still under the CI
 *  job's 25 min limit, so a stuck worker fails by its model's name before the job is killed. */
export const WORKER_LIMIT_MS = 15 * 60_000;

/** How `check_in_workers` runs its workers: how many at once, how long each may take, and the
 *  worker script (src/model-worker.ts unless a test swaps it). */
export interface WorkerOptions {
	readonly threads?: number;
	readonly limit_ms?: number;
	readonly worker?: URL;
}

/** The model `name` checked alone, as `check_models` checks it, in a worker thread of its own. A
 *  worker that throws, ends before it answers, cannot start or outlives `limit_ms` gives a failure
 *  by the model's name, and `answered` false. */
function check_in_worker(
	name: string,
	worker_url: URL,
	limit_ms: number
): Promise<{ readonly out: Outcome; readonly answered: boolean }> {
	return new Promise((resolve) => {
		let worker: Worker;
		try {
			worker = new Worker(worker_url, { workerData: name });
		} catch (error) {
			resolve({
				out: lost(name, `could not start: ${error_text(error)}`),
				answered: false
			});
			return;
		}
		const settle = (out: Outcome, answered: boolean) => {
			clearTimeout(timer);
			resolve({ out, answered });
		};
		const timer = setTimeout(() => {
			settle(lost(name, `gave no answer within ${limit_ms / 1000} s`), false);
			void worker.terminate();
		}, limit_ms);
		worker.once(
			'message',
			(
				answer:
					| { readonly error: string }
					| {
							readonly out: Omit<Outcome, 'traces'> & {
								traces: [string, string][];
							};
					  }
			) =>
				'error' in answer
					? settle(lost(name, `threw: ${answer.error}`), false)
					: settle({ ...answer.out, traces: new Map(answer.out.traces) }, true)
		);
		worker.once('error', (error) => settle(lost(name, `died: ${error_text(error)}`), false));
		worker.once('exit', (code) =>
			settle(lost(name, `ended (exit code ${code}) before it answered`), false)
		);
	});
}

/** The places in `names` in the order their models are checked: the most states first. */
export const longest_first = (names: readonly string[]): number[] => {
	const states = (name: string) => MODELS.find((m) => m.name === name)?.states ?? 0;
	return [...names.keys()].sort((a, b) => states(names[b]!) - states(names[a]!));
};

/** A run in workers: its outcome, and the models whose worker gave none (`lost`). */
export interface WorkersRun {
	readonly out: Outcome;
	readonly lost: readonly string[];
}

/** `check_models` over the models named in `names`, at the run's own app code and sizes, each in
 *  a worker thread of its own, those with the most states first, in at most `threads` lanes that
 *  each take the next model as the last one ends: the same outcome as one check of them all, in
 *  the order of `names`. Rejects a list that names a model twice. */
export async function check_in_workers(
	names: readonly string[],
	{
		threads = availableParallelism(),
		limit_ms = WORKER_LIMIT_MS,
		worker = new URL('./model-worker.ts', import.meta.url)
	}: WorkerOptions = {}
): Promise<WorkersRun> {
	const twice = names.find((name, at) => names.indexOf(name) !== at);
	if (twice !== undefined) throw new Error(`formal: ${twice} is named twice`);
	const order = longest_first(names);
	const outcomes: Outcome[] = [];
	const lost_names = new Set<string>();
	let next = 0;
	const lane = async () => {
		while (next < order.length) {
			const at = order[next++]!;
			const { out, answered } = await check_in_worker(names[at]!, worker, limit_ms);
			outcomes[at] = out;
			if (!answered) lost_names.add(names[at]!);
		}
	};
	await Promise.all(Array.from({ length: Math.min(threads, order.length) }, lane));
	return {
		out: merged(outcomes),
		lost: names.filter((name) => lost_names.has(name))
	};
}

/** Writes a run's traces into `dir` and deletes the files there that no model wrote. A run that
 *  lost a model leaves `dir` as it was: that model's traces are not in the run, so a sweep would
 *  delete its committed ones. */
export function settle_traces(
	dir: string,
	run: {
		readonly traces: ReadonlyMap<string, string>;
		readonly lost: readonly string[];
	}
): void {
	if (run.lost.length > 0) return;
	mkdirSync(dir, { recursive: true });
	for (const [file, text] of run.traces) writeFileSync(join(dir, file), text);
	for (const file of readdirSync(dir)) if (!run.traces.has(file)) rmSync(join(dir, file));
}

async function main(): Promise<void> {
	const started = performance.now();
	const { out, lost } = await check_in_workers(MODELS.map((m) => m.name));
	for (const line of out.lines) console.log(line);
	settle_traces(TRACES, { traces: out.traces, lost });
	const seconds = ((performance.now() - started) / 1000).toFixed(1);
	console.log(
		`formal: ${MODELS.length} models, ${out.properties} properties (${out.live} liveness), ${out.planted} planted bugs, ${out.states} states, ${seconds} s`
	);
	if (out.failures.length === 0) return;
	for (const f of out.failures) console.error(`formal: ${f}`);
	if (lost.length > 0)
		console.error(`formal: ${TRACES} left as it was, since ${lost.join(', ')} gave no outcome`);
	process.exit(1);
}

if (isMainThread && process.argv[1] === import.meta.filename) await main();
