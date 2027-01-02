/**
 * THE MODELS: each design in `designs/`, the code it stands for, its small sizes, the properties it
 * is checked against (from `promises/`), the bugs planted in it, and `today`: the planted bugs the
 * code on main still has.
 */

/** What a planted bug breaks when it leaves the design stuck: a state where no step it owes that
 *  changes something can be taken and the design does not rest (`GoesOnOrRests`, in `run.ts`). */
export const DEADLOCK = 'deadlock';

/** A bug planted in a design: `IF Bug("name") THEN <the bug> ELSE <the design>`. */
export interface Bug {
	readonly name: string;
	/** The one property it must break, or `DEADLOCK`. */
	readonly breaks: string;
	/** What the code would get wrong, in plain words. */
	readonly what: string;
}

/**
 * A model is held to the code one of two ways, said in the type: a rig (`rig`, a browser test that
 * walks the real code along every step of the design, internal/notes/FORMAL.md) holds its `today`
 * to the code; with none, `unrigged` says why, and its `today` is what was read from the code by
 * hand, which nothing checks. So a `today` no rig walks can never pass for one a rig does.
 */
export type Model = ModelOf & (Rigged | Unrigged);

interface Rigged {
	/** The rig that holds this design's `today` to the code. */
	readonly rig: Rig;
	readonly unrigged?: undefined;
}

interface Unrigged {
	readonly rig?: undefined;
	/** Why no rig walks the code along this design: its `today` is read by hand, unchecked. */
	readonly unrigged: string;
}

/**
 * A browser test that drives the real code along its design, step by step, over every step of its
 * state graph at the rig's sizes (smaller than the model's), comparing what the code shows with the
 * design's state after each one (src/rigs.ts).
 *
 * - `sizes`: the rig's constants; `sizes_in_words`: the same in plain words, for FORMAL.md's rig
 *   table (src/rig-table.ts writes the table from the models). Each `{Size}` in the words is filled
 *   from `sizes` (a set gives its count), each `{bug:Size}` from `bug_sizes`, so the numbers cannot
 *   drift from the sizes: only the nouns are typed. A number with no size stays as typed.
 * - `rests`: a state a walk may end in (nothing of the code's half done, so the next walk starts
 *   clean).
 * - `test`: the browser test that drives it, from the repository root; `apart`: the one that walks
 *   each planted bug to tell the code apart from it.
 * - `bug_sizes`: for a planted bug that needs more of something than the rig's sizes give, the
 *   sizes its walks are drawn at instead (only its own walks: the rig's own stay small).
 * - `unseen`: the planted bugs no step of the rig can tell from the design, each with why. Every
 *   other planted bug the rig must tell: walked along the graph of the design with that bug
 *   planted, the code differs from it at some step.
 * - `hidden`: the planted bugs `today` hides, each with why: planted beside `today`, the bug adds no
 *   step the design takes, so no walk can tell it. `test/walks.test.ts` holds each to that, so a
 *   bug stops being hidden (and its rig must tell it) the day `today` changes.
 */
export interface Rig {
	readonly sizes: Readonly<Record<string, string>>;
	readonly sizes_in_words: string;
	readonly rests: (s: Readonly<Record<string, unknown>>) => boolean;
	readonly test: string;
	readonly apart: string;
	readonly bug_sizes?: Readonly<Record<string, Readonly<Record<string, string>>>>;
	readonly unseen: Readonly<Record<string, string>>;
	readonly hidden?: Readonly<Record<string, string>>;
}

/** No rig drives @ogygia/machine's code along this design yet (the machine models with a `rig`
 *  have one: FORMAL.md's rig table, written from them, lists each). */
const MACHINE_UNRIGGED =
	'no rig drives @ogygia/machine along this design yet: its `today` is read from the code by hand';

/** StoredPage instances VaryTreePromise for its one property of a page's variants
 *  (JoinOwnVariant); the rest are the vary store's, checked by VaryTree. */
const VARY_TREE_ITS_OWN =
	"VaryTree checks it: StoredPage is the vary store's page instance, and reads VaryTreePromise only for a joiner's own variant";

type ByRegion<T> = Readonly<Record<string, T>>;

/** RegionWake: microtasks the runtime queued and has not run (the design's `Pending`). */
function wake_pending(s: Readonly<Record<string, unknown>>): boolean {
	const any = <T>(v: unknown, is: (x: T) => boolean) => Object.values(v as ByRegion<T>).some(is);
	return (
		any<number>(s.checks, (c) => c > 0) ||
		any<string>(s.run, (r) =>
			['asking', 'landed', 'broke', 'returned', 'threw', 'fxthrew'].includes(r)
		) ||
		any<boolean>(s.fx, (f) => f) ||
		any<unknown[]>(s.owed_say, (o) => o.length > 0) ||
		any<string>(s.rr, (r) => r !== 'none')
	);
}

/** VaryTree: no evict out, and every request answered or gone with its ticket ended and no put
 *  or take-back of it out (a commit half done is still to be compared where its puts land). */
function vary_tree_rests(s: Readonly<Record<string, unknown>>): boolean {
	const q = s.q as { ph: string; tk: string; cp: string; pn: string; pl: string }[];
	return (
		s.ev === 'idle' &&
		q.every(
			(x) =>
				['idle', 'done', 'gone'].includes(x.ph) &&
				!['rendering', 'committing'].includes(x.tk) &&
				x.cp !== 'wait' &&
				x.pn !== 'out' &&
				x.pl !== 'out'
		)
	);
}

/** ImageBuildEnd: no end out, and every app build's hooks over (or its first round failed, or it
 *  rebuilt since): an app build whose last hook is still to come is half done. */
function image_build_rests(s: Readonly<Record<string, unknown>>): boolean {
	const hooks = s.hooks as string[];
	const round = s.round as number[];
	const kitp = s.kitp as string[];
	return (
		(s.call as { by: string }).by === 'none' &&
		hooks.every((h, i) => h !== 'open' || round[i]! > 1 || kitp[i] === 'failed')
	);
}

/** ContentCollection: no start waiting on init, no read out, no pull answered and not taken, no
 *  retry waiting: nothing of the collection's is half done. A failure kept (a planted bug only)
 *  rests once a read was refused by it, so a walk shows the read it refuses. */
function content_collection_rests(s: Readonly<Record<string, unknown>>): boolean {
	const st = s.st as string[];
	const fw = s.fw as string[];
	const timer = s.timer as boolean[];
	const pulled = (s.pend as boolean) || s.conn === 'dropped' || s.conn === 'ended';
	const kept = s.init === 'failed' || st.includes('failed');
	return (
		(!kept || s.refusals === 1) &&
		st.every((x) => x !== 'init') &&
		fw.every((x) => x === 'none' || (x === 'listen' && !pulled)) &&
		timer.every((t) => !t)
	);
}

/** BatchStream: the client's batch over and nothing of the server's still out (no render, no
 *  stream it has not heard was let go). */
function batch_stream_rests(s: Readonly<Record<string, unknown>>): boolean {
	const rd = s.rd as string[];
	return s.cl === 'ended' && s.sv !== 'streaming' && rd.every((r) => r !== 'rendering');
}

/** LateStream: the stream stopped or closed and nothing of the page's or the regions' is still to
 *  end (no chunk being made, no region pending), so the next walk starts clean. */
function late_stream_rests(s: Readonly<Record<string, unknown>>): boolean {
	const reg = s.reg as string[];
	return s.st !== 'streaming' && s.pg !== 'running' && reg.every((r) => r !== 'pending');
}

/** IslandCodeLoad: no island waiting (on a load, the map, its HEAD or its wait between rounds), so
 *  a walk goes on until what a step started shows in each island's answer. */
function island_code_load_rests(s: Readonly<Record<string, unknown>>): boolean {
	const waiting = ['load', 'map', 'head', 'pause'];
	return (s.ph as string[]).every((p) => !waiting.includes(p));
}

/** TagIndex: no GET out, no clear's take out and no evict again out. */
function tag_index_rests(s: Readonly<Record<string, unknown>>): boolean {
	const pph = s.pph as string[];
	return s.rph === 'idle' && s.bph === 'none' && pph.every((p) => p === 'idle' || p === 'done');
}

/** QueueRules: every job pushed, no start running and no resume due at once: nothing of the
 *  queue's is half done, and a drain a planted bug left running is seen at a push. */
function queue_rules_rests(s: Readonly<Record<string, unknown>>): boolean {
	const st = s.st as string[];
	return (
		!(s.sync as boolean) && st.every((x) => x !== 'new' && x !== 'starting' && x !== 'startfree')
	);
}

interface ModelOf {
	/** The design's module, in `designs/`. */
	readonly name: string;
	/** The code it stands for, from the repository root. */
	readonly code: readonly string[];
	/** Its small sizes, each a constant and its value as TLC's configuration writes it. */
	readonly constants: Readonly<Record<string, string>>;
	/** How many distinct states its design reaches at these sizes with no bug planted. The run fails
	 *  when the checker finds another number, so a design or a size that checks less (or more) shows
	 *  in review as this number changing, with why. */
	readonly states: number;
	/** A generated machine whose states and steps it runs over (`States`, `Initial`, `Steps`). */
	readonly over?: string;
	/** State properties, each an operator of the design. */
	readonly invariants: readonly string[];
	/** Action properties (`[][…]_vars`), each an operator of the design. */
	readonly properties: readonly string[];
	/** Liveness properties (`P ~> Q`), each an operator of the design, checked under weak fairness
	 *  on each `OwedBy(o)` it declares, and on nothing else. */
	readonly liveness: readonly string[];
	/** Liveness properties also checked, each in a run of its own, under weak fairness on only some
	 *  of what the design owes: by property, an operator of the design naming that part of `Owers`.
	 *  So a property that must hold by one owed step alone (a job waiting at its deadline goes stale
	 *  by the timer, even when no holder ever releases) is checked without the rest. */
	readonly fair_only_on?: Readonly<Record<string, string>>;
	readonly bugs: readonly Bug[];
	/** Why its design owes nothing (`Owers == {}`): every step is the app's. Required exactly when
	 *  the design owes nothing, so a design never drops what it owes without saying why. */
	readonly owes_nothing?: string;
	/** The planted bugs the code on main still has, each with the issue that fixes it. */
	readonly today: readonly Today[];
	/** App code the design calls (a callback, a module's code, a component's code): what the app
	 *  may do there (`AppCalls`). The run holds it to `APP_CODE` in `run.ts`, kept apart from the
	 *  model: the kinds of app code the design calls and the moves the docs let the app take in
	 *  each. */
	readonly app_calls?: AppCalls;
	/** The operators of a promise its design instances (`Promise!Op`) that no property it lists
	 *  reads, each with why it is left out. Every other one must be read, so a property is never
	 *  dropped together with the bug planted for it. */
	readonly unread?: Readonly<Record<string, string>>;
}

/**
 * What the app may do inside app code a design calls (`Model.app_calls`): which of the design's
 * variables hold what a move reads. Each is a variable by name, never an expression: the run writes
 * every predicate over them itself, the same for every region and every attempt (`app_may` in
 * `run.ts`, with the values `APP_CODE` lists apart from the model), so a model cannot narrow where
 * app code runs, or where a move can start, to some regions or some attempts.
 *
 * - `call`: the app code running, a record: its kind (the idle kind when none runs), its attempt,
 *   and the fields that name its site, the same when a throw runs it again.
 * - `failed`: what the design keeps of the app's failures: it changes when app code fails for good.
 * - `page`: each region's place, by region (its domain is the design's regions).
 * - `wake`: each region's wake, by region.
 * - `limits`: by move, the bound the model's sizes put on it, a state predicate of `r` (a move
 *   with none applies wherever its effect can start). It refuses the move only where the design's
 *   own app step cannot take it either: where a size is spent.
 * - `sizes`: the design's variables its sizes bound (what it counts, or what a count is kept
 *   for). A limit reads only these and constants, after following the design's definitions.
 */
export interface AppCalls {
	readonly call: string;
	readonly failed: string;
	readonly page: string;
	readonly wake: string;
	readonly limits?: Readonly<Record<string, string>>;
	readonly sizes: readonly string[];
}

/** A planted bug the code on main still has. */
export interface Today {
	readonly bug: string;
	readonly issue: number;
	/** What of the issue the model shows, and what its rig takes from Kit's behavior instead of
	 *  the code. Said when the model shows only part of the issue, or the rig's own Kit stand-in
	 *  is what makes the bug happen. */
	readonly note?: string;
}

/** Flights' rig at two callers: the planted bugs a second caller shows (a join, a fresh get while a
 *  flight is out, a caller left behind), walked from where each forks in `formal-rig`. */
const TWO_CALLERS: Readonly<Record<string, string>> = {
	Callers: '{"c1", "c2"}',
	MaxFlights: '2',
	Attempts: '2'
};

export const MODELS: readonly Model[] = [
	{
		name: 'Moves',
		code: ['packages/machine/src/run.ts', 'packages/machine/src/scope.ts'],
		states: 267,
		constants: { Observers: '{1, 2}', MaxMoves: '3' },
		invariants: ['HeardInOrder', 'HeardAll', 'CleanupOnce', 'CleanupRan'],
		properties: [],
		liveness: ['MovesReturn'],
		bugs: [
			{
				name: 'nested_notify',
				breaks: 'HeardInOrder',
				what: 'a move made inside an observer is told to every observer at once, before the move that observer was told reached the rest'
			},
			{
				name: 'drop_nested',
				breaks: 'HeardAll',
				what: 'a move made while observers are being told is never told'
			},
			{
				name: 'detach_late',
				breaks: 'CleanupOnce',
				what: 'a move leaves its visit only once its cleanups ran, so a move made inside one of them closes that visit again'
			},
			{
				name: 'no_clean_nested',
				breaks: 'CleanupRan',
				what: 'a move made inside a cleanup does not close the visit it leaves'
			},
			{
				name: 'return_top_only',
				breaks: DEADLOCK,
				what: 'a move made inside another move never returns, so the move it was made in never ends'
			},
			{
				name: 'returns_spin',
				breaks: 'MovesReturn',
				what: 'a move made inside another move goes round without returning, so neither move ever ends'
			}
		],
		unread: {
			'MachinePromise!NoMoveAfterStop': 'a stopped machine is Waits: Moves has no stop()',
			'MachinePromise!MovesOnlyWhenIn':
				'move(from, to) is Waits: Moves models go() and its observers'
		},
		today: [],
		unrigged: MACHINE_UNRIGGED
	},
	{
		name: 'Waits',
		code: ['packages/machine/src/run.ts'],
		states: 2671,
		constants: { Waiters: '{"w1", "w2"}' },
		over: 'Machine_machine_stage_stage',
		invariants: ['NeverHangs', 'ValueIsItsState'],
		properties: ['StaleOnlyWhenOut', 'NoMoveAfterStop', 'MovesOnlyFromItsFrom'],
		liveness: [],
		bugs: [
			{
				name: 'keep_unreachable',
				breaks: 'NeverHangs',
				what: 'a move leaves a wait out although its state can no longer be reached'
			},
			{
				name: 'stop_keeps_waits',
				breaks: 'NeverHangs',
				what: 'stop() leaves the waits out'
			},
			{
				name: 'no_check_at_wait',
				breaks: 'NeverHangs',
				what: 'a wait for a state already out of reach is left out instead of settling STALE at once'
			},
			{
				name: 'settle_any',
				breaks: 'ValueIsItsState',
				what: 'a move settles every wait with the state it entered, whatever state each waited for'
			},
			{
				name: 'reach_one_step',
				breaks: 'StaleOnlyWhenOut',
				what: 'the states ahead are read one step deep, so a wait for a state two steps away is STALE at once'
			},
			{
				name: 'move_after_stop',
				breaks: 'NoMoveAfterStop',
				what: 'move(from, to) after stop() still moves the machine'
			},
			{
				name: 'move_from_anywhere',
				breaks: 'MovesOnlyFromItsFrom',
				what: 'move(from, to) moves even when something else moved the machine out of from first'
			}
		],
		owes_nothing:
			"every step is the app's: a wait, a move, a stop. A wait settles in the step that answers it or puts its state out of reach, so nothing is left in flight between steps",
		unread: {
			'StalePromise!NoStalePart':
				'the parts of a wait and its scope are Whole: Waits models one wait on one machine',
			'StalePromise!SettledOnceClosed':
				'the parts of a wait and its scope are Whole: Waits models one wait on one machine',
			'StalePromise!PartsSettled':
				'the parts of a wait and its scope are Whole: Waits models one wait on one machine',
			'StalePromise!Settled':
				'the parts of a wait and its scope are Whole: Waits models one wait on one machine',
			'StalePromise!NoLateAnswer':
				'the parts of a wait and its scope are Whole: Waits models one wait on one machine',
			'MachinePromise!HeardInOrder': 'observers are Moves: Waits has none',
			'MachinePromise!HeardAll': 'observers are Moves: Waits has none',
			'MachinePromise!AtMostOnce': "a visit's cleanups are Moves: Waits has none",
			'MachinePromise!Once': "a visit's cleanups are Moves: Waits has none",
			'MachinePromise!Returned': 'moves made inside moves are Moves: Waits makes one at a time'
		},
		today: [],
		unrigged: MACHINE_UNRIGGED
	},
	{
		name: 'Whole',
		code: ['packages/machine/src/scope.ts', 'packages/machine/src/stale.ts'],
		states: 23,
		constants: { Parts: '{"p1", "p2"}' },
		invariants: ['Fresh', 'NeverHangs'],
		properties: ['NoLateAnswer'],
		liveness: ['SettlesWithItsParts'],
		bugs: [
			{
				name: 'first_only',
				breaks: 'Fresh',
				what: 'only the first part of the array is checked for STALE'
			},
			{
				name: 'close_waits_for_work',
				breaks: 'NeverHangs',
				what: 'a task waits for its work when its scope closes, instead of giving STALE at once'
			},
			{
				name: 'late_answer',
				breaks: 'NoLateAnswer',
				what: "work that lands after its scope closed gives its answer: the scope's close is not checked"
			},
			{
				name: 'stale_never_lands',
				breaks: 'SettlesWithItsParts',
				what: 'a wait whose parts all settled, one of them STALE, never settles while its scope stays open'
			}
		],
		unread: {
			'StalePromise!CanStillCome':
				'a wait on one machine state is Waits: Whole models a wait on its parts',
			'StalePromise!ValueIsItsState':
				'a wait on one machine state is Waits: Whole models a wait on its parts',
			'StalePromise!StaleOnlyWhenOut':
				'a wait on one machine state is Waits: Whole models a wait on its parts'
		},
		today: [],
		unrigged: MACHINE_UNRIGGED
	},
	{
		name: 'Scope',
		code: ['packages/machine/src/scope.ts'],
		states: 53125,
		constants: { Cleanups: '{1, 2, 3}' },
		invariants: ['RunsOnce', 'NothingLeft', 'NewestFirst'],
		properties: [
			'ChildFirst',
			'AtOnceWhenClosed',
			'ChildrenBeforeSignal',
			'SiblingsNewestFirst',
			'SignalBeforeRest',
			'ThrowsWhatThrew'
		],
		liveness: ['ClosesReturn'],
		bugs: [
			{
				name: 'close_reruns',
				breaks: 'RunsOnce',
				what: 'a scope is marked closed only once its cleanups ran, so a cleanup that closes it again runs them all again'
			},
			{
				name: 'keep_after_close',
				breaks: 'NothingLeft',
				what: 'a cleanup given to a closed scope is held, and never runs'
			},
			{
				name: 'oldest_first',
				breaks: 'NewestFirst',
				what: 'a close runs its cleanups oldest first'
			},
			{
				name: 'parent_first',
				breaks: 'ChildFirst',
				what: 'a close runs its own cleanups before it closes its child'
			},
			{
				name: 'parent_runs_inside_child',
				breaks: 'ChildFirst',
				what: "a parent closed by its child's cleanup runs its own cleanups at once, while the child still has cleanups to run"
			},
			{
				name: 'resume_skips_middle',
				breaks: 'ChildFirst',
				what: "a close whose child's close returned early, waiting on a grandchild's close further up, runs its own cleanups before its child's"
			},
			{
				name: 'closed_waits_for_child',
				breaks: 'AtOnceWhenClosed',
				what: 'a cleanup given to a closed parent while its child is still closing is held until the child is done, instead of running at once'
			},
			{
				name: 'siblings_oldest_first',
				breaks: 'SiblingsNewestFirst',
				what: 'a close closes its children oldest first'
			},
			{
				name: 'abort_first',
				breaks: 'ChildrenBeforeSignal',
				what: "a close aborts its scope's signal as it starts, before its children are closed"
			},
			{
				name: 'abort_last',
				breaks: 'SignalBeforeRest',
				what: "a close aborts its scope's signal only once its cleanups ran"
			},
			{
				name: 'child_throw_lost',
				breaks: 'ThrowsWhatThrew',
				what: "what a child's close threw is not thrown by its parent's close"
			},
			{
				name: 'owed_throw_lost',
				breaks: 'ThrowsWhatThrew',
				what: "a child's close that goes on into the parent close it owes throws only the parent's errors, and loses its own"
			},
			{
				name: 'return_bottom_only',
				breaks: DEADLOCK,
				what: "a close made inside another scope's close never returns, so the close it was made in never ends"
			},
			{
				name: 'close_spins',
				breaks: 'ClosesReturn',
				what: 'a close made inside another close, its cleanups all run, takes its cleanups again instead of returning, for ever, so neither close ends'
			}
		],
		today: [],
		rig: {
			sizes: { Cleanups: '{1, 2}' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '4 scopes, {Cleanups} cleanups',
			rests: (s) => (s.stack as unknown[]).length === 0,
			test: 'packages/machine/test/formal-scope.node.test.ts',
			apart: 'packages/machine/test/formal-scope-apart.node.test.ts',
			unseen: {
				close_reruns:
					"its graph has no end: a scope never marked closed is closed again by each cleanup that closes it, and each close adds a frame, so no plan can be drawn. The rig compares each scope's `closed` after every call of the code, so code that marks a scope closed late differs on its own walks",
				return_bottom_only:
					'it leaves the design stuck: from where it forks no walk reaches a rest, so none can be drawn. A close made inside a close is walked on the main walks, and code whose nested close never returns leaves the cleanups after it unrun there'
			}
		}
	},
	{
		name: 'ScopeHolds',
		code: ['packages/machine/src/scope.ts'],
		states: 47390,
		constants: { Holds: '{1, 2, 3}', Tasks: '{1, 2}' },
		invariants: ['RunsOnce', 'LetGo', 'StaleOnceClosed'],
		properties: [
			'NeverSet',
			'StaleWithoutRunning',
			'ReleasedAtOnce',
			'SignalFirst',
			'AnswersWhileOpen',
			'ThrowsWhatThrew'
		],
		liveness: ['ClosesReturn'],
		bugs: [
			{
				name: 'release_twice',
				breaks: 'RunsOnce',
				what: 'a close lets go again of a listener or a timer its early release let go of already'
			},
			{
				name: 'throw_stops_rest',
				breaks: 'LetGo',
				what: "a release that throws ends the close's releases, so what the scope held after it stays held"
			},
			{
				name: 'set_after_close',
				breaks: 'NeverSet',
				what: 'a listener or a timer given to a closed scope is set'
			},
			{
				name: 'task_runs_closed',
				breaks: 'StaleWithoutRunning',
				what: 'a task started on a closed scope runs its work before it gives STALE'
			},
			{
				name: 'release_late',
				breaks: 'ReleasedAtOnce',
				what: 'an early release does not let go: what it releases stays held until the close'
			},
			{
				name: 'release_first',
				breaks: 'SignalFirst',
				what: 'a close lets go of its listeners and timers before it aborts its signal'
			},
			{
				name: 'task_hangs',
				breaks: 'StaleOnceClosed',
				what: 'a close does not settle the tasks still waiting: each waits for its work, which may never land'
			},
			{
				name: 'answer_after_close',
				breaks: 'AnswersWhileOpen',
				what: 'a task whose work lands after its scope closed gives what landed: the close does not settle it and the landing does not read the signal'
			},
			{
				name: 'release_throw_lost',
				breaks: 'ThrowsWhatThrew',
				what: "a release's throw is caught and dropped: the close throws only its cleanup's"
			},
			{
				name: 'release_spins',
				breaks: 'ClosesReturn',
				what: 'a release that throws sends the close back to take what the scope holds, which still holds it, for ever'
			}
		],
		today: [],
		rig: {
			sizes: { Holds: '{1, 2, 3}', Tasks: '{1}' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '1 scope, {Holds} holds, {Tasks} task, 1 cleanup',
			rests: (s) => s.phase === 'none',
			test: 'packages/machine/test/formal-scope-holds.node.test.ts',
			apart: 'packages/machine/test/formal-scope-holds-apart.node.test.ts',
			unseen: {
				release_spins:
					'it leaves the design stuck: from where it forks no walk reaches a rest, so none can be drawn. A release that throws is walked on the main walks, and code that never ends its close there never returns the call'
			}
		}
	},
	{
		name: 'Flights',
		code: [
			'packages/machine/src/flights.ts',
			'packages/machine/src/flight.ts',
			'packages/machine/src/policy.ts'
		],
		states: 168533,
		constants: { Callers: '{"c1", "c2"}', MaxFlights: '3', Attempts: '2' },
		invariants: ['OneFlight', 'KeptIsAnAnswer', 'NoCallerHangs', 'LastOutStops', 'RaisedToCallers'],
		properties: [
			'FreshStarts',
			'KeptBeside',
			'FailsAfterLastTry',
			'NoTryAfterEnd',
			'FailureToAll',
			'NeverLowered',
			'HeldUntilLands',
			'TimeoutToAll',
			'NoTryAfterDeadline',
			'RaiseHeard',
			'OnlyTheTryOut'
		],
		liveness: ['CallerHears'],
		bugs: [
			{
				name: 'no_join',
				breaks: 'OneFlight',
				what: 'a get while a flight is out starts another flight instead of joining it'
			},
			{
				name: 'keep_failure',
				breaks: 'KeptIsAnAnswer',
				what: 'a failure is kept, so later gets are given it'
			},
			{
				name: 'late_kept',
				breaks: 'KeptIsAnAnswer',
				what: 'the work of a dropped flight lands later and its answer is kept'
			},
			{
				name: 'drop_forgets_callers',
				breaks: 'NoCallerHangs',
				what: 'drop() ends the flight but its callers never hear STALE'
			},
			{
				name: 'leave_keeps_flight',
				breaks: 'LastOutStops',
				what: 'the last caller leaving does not stop the work'
			},
			{
				name: 'fresh_joins',
				breaks: 'FreshStarts',
				what: 'a fresh get while a flight is out joins it instead of starting a new one'
			},
			{
				name: 'fresh_gives_kept',
				breaks: 'FreshStarts',
				what: 'a fresh get with an answer kept gives the kept answer instead of running again'
			},
			{
				name: 'fresh_strands_callers',
				breaks: 'NoCallerHangs',
				what: 'a fresh get ends the flight out, but its callers never hear STALE'
			},
			{
				name: 'fresh_drops_kept',
				breaks: 'KeptBeside',
				what: 'a fresh flight lets the kept answer go as it starts, before it lands'
			},
			{
				name: 'fail_first_try',
				breaks: 'FailsAfterLastTry',
				what: 'a flight fails with its first failed try, though its retry policy gives more tries'
			},
			{
				name: 'drop_keeps_wait',
				breaks: 'NoTryAfterEnd',
				what: "a drop does not cancel the wait between a flight's tries, so the dropped flight runs another try when it ends"
			},
			{
				name: 'failure_stales_joiners',
				breaks: 'FailureToAll',
				what: 'a flight two callers share fails, and its callers get STALE instead of the failure'
			},
			{
				name: 'join_lowers',
				breaks: 'NeverLowered',
				what: 'a join at a lower priority lowers the flight to it'
			},
			{
				name: 'join_no_raise',
				breaks: 'RaisedToCallers',
				what: 'a join at a higher priority does not raise the flight'
			},
			{
				name: 'leave_lowers',
				breaks: 'NeverLowered',
				what: 'a caller that leaves takes its raise back: the flight drops to the highest priority of the callers still waiting'
			},
			{
				name: 'shared_never_lands',
				breaks: 'CallerHears',
				what: 'the work of a flight two callers share never lands, so neither caller hears it'
			},
			{
				name: 'pin_ignored',
				breaks: 'HeldUntilLands',
				what: 'the last caller with a signal leaving aborts the flight, though a caller with no signal still waits on it'
			},
			{
				name: 'timeout_stales',
				breaks: 'TimeoutToAll',
				what: "a flight's deadline passes, and its callers get STALE instead of the timeout"
			},
			{
				name: 'deadline_keeps_wait',
				breaks: 'NoTryAfterDeadline',
				what: 'the deadline passing in the wait between tries does not cancel the wait, so a try runs after it'
			},
			{
				name: 'raise_unheard',
				breaks: 'RaiseHeard',
				what: 'a join that raises the flight does not tell the try out'
			},
			{
				name: 'listeners_kept',
				breaks: 'OnlyTheTryOut',
				what: 'a new try keeps the listeners of the tries before it, so a raise is heard by a try that already failed'
			},
			{
				name: 'wait_raise_heard',
				breaks: 'OnlyTheTryOut',
				what: 'a raise made in the wait between tries calls the listener of the try that failed before it (the next try still starts at the raised priority)'
			}
		],
		today: [],
		rig: {
			sizes: { Callers: '{"c1"}', MaxFlights: '2', Attempts: '2' },
			sizes_in_words:
				'{Callers} caller, {MaxFlights} flights, {Attempts} tries ({bug:Callers} callers: `bug_sizes`)',
			bug_sizes: {
				no_join: TWO_CALLERS,
				fresh_joins: TWO_CALLERS,
				fresh_strands_callers: TWO_CALLERS,
				failure_stales_joiners: TWO_CALLERS,
				join_lowers: TWO_CALLERS,
				join_no_raise: TWO_CALLERS,
				leave_lowers: TWO_CALLERS,
				pin_ignored: TWO_CALLERS,
				raise_unheard: TWO_CALLERS,
				listeners_kept: TWO_CALLERS,
				wait_raise_heard: TWO_CALLERS
			},
			rests: () => true,
			test: 'packages/machine/test/formal-flights.node.test.ts',
			apart: 'packages/machine/test/formal-flights-apart.node.test.ts',
			unseen: {
				shared_never_lands:
					'it only takes steps away (a shared flight landing): the rig walks every step of the design, so code whose shared flight never lands differs on its own walks, where it lands'
			}
		}
	},
	{
		name: 'FlightsRoom',
		code: ['packages/machine/src/flights.ts', 'packages/machine/src/flights-full.ts'],
		states: 2596,
		constants: { Keys: '3', Callers: '{"c1"}', Max: '2' },
		invariants: ['WithinMax'],
		properties: ['TooHeavy', 'ExpiredFirst', 'LeastRecentFirst', 'KeptBeside', 'NotPastItsTime'],
		liveness: ['CallerHears'],
		bugs: [
			{
				name: 'no_trim',
				breaks: 'WithinMax',
				what: 'an answer kept past `max` lets nothing go'
			},
			{
				name: 'heavy_kept',
				breaks: 'TooHeavy',
				what: 'an answer heavier than `max` is kept, so the answers kept before it go to make room for it'
			},
			{
				name: 'size_before_age',
				breaks: 'ExpiredFirst',
				what: 'room is made from the least recently used, while answers past their time stay'
			},
			{
				name: 'mru_goes',
				breaks: 'LeastRecentFirst',
				what: 'room is made from the most recently used first'
			},
			{
				name: 'use_not_counted',
				breaks: 'LeastRecentFirst',
				what: 'a get of a kept answer is not counted as a use, so an answer just read goes first'
			},
			{
				name: 'beside_goes',
				breaks: 'KeptBeside',
				what: 'room is made from an answer kept beside a fresh flight out, before that flight lands'
			},
			{
				name: 'expired_given',
				breaks: 'NotPastItsTime',
				what: 'a get answers with a kept answer past its time'
			},
			{
				name: 'beside_never_lands',
				breaks: 'CallerHears',
				what: 'the work of a fresh flight beside a kept answer never lands, so its callers never hear it'
			}
		],
		today: [],
		rig: {
			sizes: { Keys: '2', Callers: '{"c1"}', Max: '2' },
			sizes_in_words:
				'{Keys} keys, a max of {Max}, {Callers} caller ({bug:Keys} keys: `bug_sizes`)',
			bug_sizes: {
				size_before_age: { Keys: '3', Callers: '{"c1"}', Max: '2' },
				use_not_counted: { Keys: '3', Callers: '{"c1"}', Max: '2' }
			},
			rests: () => true,
			test: 'packages/machine/test/formal-flights-keys.node.test.ts',
			apart: 'packages/machine/test/formal-flights-keys-apart.node.test.ts',
			unseen: {
				beside_never_lands:
					'it only takes steps away (a flight landing): the rig walks every step of the design, so code whose flight never lands differs on its own walks, where it lands'
			}
		}
	},
	{
		name: 'FlightsWorld',
		code: ['packages/machine/src/flights.ts', 'packages/machine/src/flights-full.ts'],
		states: 24356,
		constants: { Keys: '2', Callers: '{"c1", "c2"}', WKeys: '1' },
		invariants: ['NoCallerHangs'],
		properties: ['MovedIsStale', 'MoveDrops', 'MoveLeaves'],
		liveness: ['CallerHears'],
		bugs: [
			{
				name: 'moved_answer_given',
				breaks: 'MovedIsStale',
				what: 'an answer that touches a world key moved while it was out is given to its callers'
			},
			{
				name: 'moved_answer_kept',
				breaks: 'MovedIsStale',
				what: 'an answer that touches a world key moved while it was out is kept, though its callers get STALE'
			},
			{
				name: 'move_keeps_kept',
				breaks: 'MoveDrops',
				what: 'a move of a world key leaves a kept answer that touches it'
			},
			{
				name: 'move_drops_all',
				breaks: 'MoveLeaves',
				what: 'a move of one world key drops every kept answer, those that touch other keys or none too'
			},
			{
				name: 'move_ends_flights',
				breaks: 'MoveLeaves',
				what: 'a move of a world key ends a flight out with nothing kept, instead of judging its answer when it lands'
			},
			{
				name: 'move_strands_callers',
				breaks: 'NoCallerHangs',
				what: 'a move ends a flight, but its callers never hear STALE'
			},
			{
				name: 'moved_never_lands',
				breaks: 'CallerHears',
				what: 'the work of a flight whose world moved while it was out never lands, so its callers never hear it'
			}
		],
		today: [],
		rig: {
			sizes: { Keys: '1', Callers: '{"c1"}', WKeys: '1' },
			sizes_in_words: '{Keys} key, {WKeys} world key, {Callers} caller',
			rests: () => true,
			test: 'packages/machine/test/formal-flights-keys.node.test.ts',
			apart: 'packages/machine/test/formal-flights-keys-apart.node.test.ts',
			unseen: {
				moved_never_lands:
					'it only takes steps away (a flight landing): the rig walks every step of the design, so code whose flight never lands differs on its own walks, where it lands'
			}
		}
	},
	{
		name: 'Stage',
		code: ['packages/machine/src/stage.ts'],
		states: 2618,
		constants: { MaxSteps: '3' },
		invariants: [
			'RunsOnce',
			'AllGivenBack',
			'ClosedFirst',
			'NewestFirst',
			'Committed',
			'UndoThenDiscard',
			'NotUndone',
			'SaidOnce',
			'SignalAborts',
			'StaleGivesBack'
		],
		properties: ['CommitRefused', 'ThrowsOn', 'ReadyAnswers'],
		liveness: ['ReadySettles'],
		bugs: [
			{
				name: 'close_skips_built',
				breaks: 'ClosedFirst',
				what: "the owner's close discards a stage still building, but not one built and not yet committed, so its discard steps never run"
			},
			{
				name: 'throw_stops_rest',
				breaks: 'AllGivenBack',
				what: 'a discard step that throws stops the run, so the steps older than it never run'
			},
			{
				name: 'discard_oldest_first',
				breaks: 'NewestFirst',
				what: 'a discard runs the steps it holds oldest first'
			},
			{
				name: 'late_give_kept',
				breaks: 'AllGivenBack',
				what: 'a discard step the build gives once the stage was discarded is held, and never runs'
			},
			{
				name: 'rerun_on_late_throw',
				breaks: 'RunsOnce',
				what: 'a build that throws after the owner closed discards again, so its discard steps run twice'
			},
			{
				name: 'commit_runs_discards',
				breaks: 'Committed',
				what: 'a commit that returns runs the discard steps it holds instead of dropping them'
			},
			{
				name: 'close_discards_committing',
				breaks: 'Committed',
				what: "a commit that closes the owner is discarded by the owner's close, so what it switched in is given back though it commits"
			},
			{
				name: 'commit_after_close',
				breaks: 'CommitRefused',
				what: "commit() does not look at the owner's close, so a commit made where the stage's signal aborts runs the app's commit"
			},
			{
				name: 'commit_unbuilt',
				breaks: 'CommitRefused',
				what: "commit() does not wait for the build, so a commit made while it runs runs the app's commit with nothing built"
			},
			{
				name: 'throw_returns_false',
				breaks: 'ThrowsOn',
				what: 'a commit whose app code throws puts it back and answers false instead of throwing'
			},
			{
				name: 'discard_before_undo',
				breaks: 'UndoThenDiscard',
				what: 'a commit that throws runs the discard steps before its undo steps'
			},
			{
				name: 'undo_oldest_first',
				breaks: 'UndoThenDiscard',
				what: 'a commit that throws runs its undo steps oldest first'
			},
			{
				name: 'commit_runs_undo',
				breaks: 'NotUndone',
				what: 'a commit that returns runs its undo steps, putting back what it switched in'
			},
			{
				name: 'step_throw_unsaid',
				breaks: 'SaidOnce',
				what: 'a discard or undo step that throws is caught and never said'
			},
			{
				name: 'close_keeps_ready',
				breaks: 'ReadyAnswers',
				what: "the owner's close does not settle ready, so a build that lands after it gives its value though the owner closed first"
			},
			{
				name: 'commit_keeps_life',
				breaks: 'SignalAborts',
				what: "a commit that returns leaves the stage's life open, so its signal never aborts though the stage ended"
			},
			{
				name: 'land_keeps_ready',
				breaks: 'ReadySettles',
				what: 'the build lands and ready never settles, so the stage is never built'
			},
			{
				name: 'stale_keeps_building',
				breaks: 'StaleGivesBack',
				what: "a build that gives STALE while the owner is open leaves the stage building: ready is STALE, but commit() is refused and the discard steps wait for the owner's close"
			},
			{
				name: 'close_hangs',
				breaks: DEADLOCK,
				what: "the owner's close of a built stage never runs the stage's cleanup, so the close never returns"
			}
		],
		today: [],
		rig: {
			sizes: { MaxSteps: '3' },
			sizes_in_words: '{MaxSteps} steps given',
			rests: (s) =>
				s.fn === 'none' &&
				s.win === false &&
				(s.run as unknown[]).length === 0 &&
				s.after === 'none',
			test: 'packages/machine/test/formal-stage.node.test.ts',
			apart: 'packages/machine/test/formal-stage-apart.node.test.ts',
			unseen: {
				close_hangs:
					'it leaves the design stuck: from where it forks no walk reaches a rest, so none can be drawn. The close of a built stage is walked on the main walks, and code whose close never runs the cleanup leaves the discard steps unrun there'
			}
		}
	},
	{
		name: 'World',
		code: ['packages/machine/src/world.ts'],
		states: 4369,
		constants: { Keys: '{1, 2, 3, 4}', KeysKept: '2', MaxMoves: '3' },
		invariants: [
			'NeverKeptWhenNot',
			'OnlyWhatReadKeys',
			'FloorPutsOut',
			'FutureNeverFresh',
			'AnythingMoved'
		],
		properties: ['OnlyForward', 'EmptyMovesNothing'],
		liveness: [],
		bugs: [
			{
				name: 'keyed_same_stamp',
				breaks: 'OnlyForward',
				what: 'a bump of some keys records them at the stamp the world already shows, without moving it on'
			},
			{
				name: 'empty_moves',
				breaks: 'EmptyMovesNothing',
				what: 'a bump of no keys moves the stamp on, so every stamp before it goes out of date though nothing moved'
			},
			{
				name: 'keyed_bump_clears',
				breaks: 'NeverKeptWhenNot',
				what: 'a bump of some keys forgets the moves of every other key, so data that read one of those is kept though it moved'
			},
			{
				name: 'whole_keeps_floor',
				breaks: 'NeverKeptWhenNot',
				what: 'a bump of the whole world forgets every key but leaves the floor where it was, so a stamp from before it is fresh about keys it never read again'
			},
			{
				name: 'fold_forgets_floor',
				breaks: 'FloorPutsOut',
				what: 'a key folded out of the line is forgotten without raising the floor, so a stamp from before its move is fresh about it'
			},
			{
				name: 'fold_first_floor',
				breaks: 'NeverKeptWhenNot',
				what: 'a bump that folds two keys out of the line sets the floor from the older of them, so a stamp from between their moves is fresh about the newer one though it moved'
			},
			{
				name: 'fold_newest',
				breaks: 'OnlyWhatReadKeys',
				what: 'past the keys it remembers, the newest move folds into the floor instead of the oldest, so data that read none of the moved keys goes out of date'
			},
			{
				name: 'moved_keeps_place',
				breaks: 'OnlyWhatReadKeys',
				what: 'a key moved again keeps its place in the line, so its newest move folds first and the floor jumps past moves still remembered'
			},
			{
				name: 'future_fresh',
				breaks: 'FutureNeverFresh',
				what: 'fresh(stamp, keys) does not refuse a stamp past the world now, so a stamp from the future is fresh'
			},
			{
				name: 'unkeyed_reads_keys',
				breaks: 'AnythingMoved',
				what: 'fresh(stamp) with no keys asks about no keys, so a stamp is fresh though a key moved since'
			}
		],
		owes_nothing:
			"every step is the app's: a stamp, a bump and a read are each one synchronous call, so nothing is left in flight between steps",
		today: [],
		rig: {
			sizes: { Keys: '{1, 2, 3}', KeysKept: '2', MaxMoves: '3' },
			sizes_in_words: '{Keys} keys, {KeysKept} kept, {MaxMoves} moves',
			bug_sizes: { fold_first_floor: { Keys: '{1, 2, 3, 4}' } },
			rests: () => true,
			test: 'packages/machine/test/formal-world.node.test.ts',
			apart: 'packages/machine/test/formal-world-apart.node.test.ts',
			unseen: {}
		}
	},
	{
		name: 'Cache',
		code: ['packages/machine/src/cache.ts', 'packages/machine/src/lru.ts'],
		states: 44722,
		constants: { Keys: '{1, 2, 3, 4}', Pinned: '{1, 2}', Max: '2', MaxSets: '3', MaxStamp: '1' },
		invariants: ['Bounded', 'KeepsNothing'],
		properties: ['ExpiredFirst', 'LeastRecentFirst', 'PinnedStays', 'NeverOlder', 'SetsAnswered'],
		liveness: [],
		bugs: [
			{
				name: 'no_room',
				breaks: 'Bounded',
				what: 'a set past `max` that values not pinned could make room for keeps its value without letting any go'
			},
			{
				name: 'keeps_over_pinned',
				breaks: 'Bounded',
				what: 'a set only pinned values could make room for keeps its own value past `max`'
			},
			{
				name: 'refuses_with_room',
				breaks: 'SetsAnswered',
				what: 'a set past `max` is refused although values not pinned could make the room'
			},
			{
				name: 'refused_sizes',
				breaks: 'SetsAnswered',
				what: 'a set lets the least recently used go for size, then says `false` and keeps nothing'
			},
			{
				name: 'refused_drops_own',
				breaks: 'SetsAnswered',
				what: 'a set refused for a newer value lets what its key held go'
			},
			{
				name: 'size_before_age',
				breaks: 'ExpiredFirst',
				what: 'a set past `max` lets the least recently used go for size before the values past their age'
			},
			{
				name: 'mru_first',
				breaks: 'LeastRecentFirst',
				what: 'past `max` the most recently used goes first'
			},
			{
				name: 'get_no_use',
				breaks: 'LeastRecentFirst',
				what: 'a get is no use, so a value just read goes for size before one read longer ago'
			},
			{
				name: 'peek_uses',
				breaks: 'LeastRecentFirst',
				what: 'a peek is a use, so a value only peeked at stays while one read since goes for size'
			},
			{
				name: 'size_takes_pinned',
				breaks: 'PinnedStays',
				what: 'a pinned value goes for size like any other'
			},
			{
				name: 'stamp_ignored',
				breaks: 'NeverOlder',
				what: 'a value made at an older stamp replaces the newer one its key holds'
			},
			{
				name: 'set_after_end',
				breaks: 'KeepsNothing',
				what: 'an ended cache still keeps a value set after its end'
			},
			{
				name: 'timer_never_set',
				breaks: DEADLOCK,
				what: 'no timer is set for the values past their age, so they are held for ever'
			}
		],
		unread: {
			'CachePromise!HeardInOrder': 'the notices are CacheNotices: Cache models what goes and why',
			'CachePromise!Went': 'the notices are CacheNotices: Cache models what goes and why',
			'CachePromise!Heard': 'the notices are CacheNotices: Cache models what goes and why',
			'CachePromise!SaidOnce': 'the notices are CacheNotices: Cache models what goes and why'
		},
		today: [],
		rig: {
			sizes: { Keys: '{1, 2, 3, 4}', Pinned: '{1, 2}', Max: '2', MaxSets: '3', MaxStamp: '0' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '{Keys} keys, {Pinned} pinned, a max of {Max}, {MaxSets} values, 1 stamp',
			bug_sizes: { stamp_ignored: { MaxStamp: '1' }, refused_drops_own: { MaxStamp: '1' } },
			rests: (s) => !(s.held as { aged: boolean }[]).some((e) => e.aged),
			test: 'packages/machine/test/formal-cache.node.test.ts',
			apart: 'packages/machine/test/formal-cache-apart.node.test.ts',
			unseen: {
				timer_never_set:
					'it leaves the design stuck: from where it forks no walk reaches a rest, so none can be drawn. Every value past its age is let go by the timer on the main walks, and code that sets no timer for one is seen there'
			}
		}
	},
	{
		name: 'CacheNotices',
		code: ['packages/machine/src/cache.ts'],
		states: 9581,
		constants: { Keys: '{1, 2, 3}', Max: '2', MaxSets: '3' },
		invariants: ['HeardInOrder', 'SaidOnce'],
		properties: [],
		liveness: ['AllHeard'],
		bugs: [
			{
				name: 'tell_newest_first',
				breaks: 'HeardInOrder',
				what: 'the notices due are told newest first'
			},
			{
				name: 'nested_tell',
				breaks: 'HeardInOrder',
				what: 'what a set or delete inside a notice lets go is told before the notices already due'
			},
			{
				name: 'again_noticed',
				breaks: 'HeardInOrder',
				what: "the same value set again is noticed 'delete', though it stays"
			},
			{
				name: 'throw_unsaid',
				breaks: 'SaidOnce',
				what: 'a notice that throws is caught and never reported'
			},
			{
				name: 'throw_stops_rest',
				breaks: 'AllHeard',
				what: 'a notice that throws drops the notices due after it, so those values are never heard'
			},
			{
				name: 'throw_ends_call',
				breaks: DEADLOCK,
				what: 'a notice that throws ends the call that tells them, so the notices due after it wait for the next call'
			}
		],
		unread: {
			'CachePromise!Bounded': 'what goes and why is Cache: CacheNotices models the notices',
			'CachePromise!ExpiredFirst': 'what goes and why is Cache: CacheNotices models the notices',
			'CachePromise!LeastRecentFirst':
				'what goes and why is Cache: CacheNotices models the notices',
			'CachePromise!PinnedStays': 'what goes and why is Cache: CacheNotices models the notices',
			'CachePromise!NeverOlder': 'what goes and why is Cache: CacheNotices models the notices',
			'CachePromise!Refused': 'what goes and why is Cache: CacheNotices models the notices',
			'CachePromise!KeptWhenRoom': 'what goes and why is Cache: CacheNotices models the notices',
			'CachePromise!KeepsNothing': 'what goes and why is Cache: CacheNotices models the notices'
		},
		today: [],
		rig: {
			sizes: { Keys: '{1, 2, 3}', Max: '2', MaxSets: '3' },
			sizes_in_words: '{Keys} keys, a max of {Max}, {MaxSets} values',
			rests: (s) => s.fn === 'none',
			test: 'packages/machine/test/formal-cache.node.test.ts',
			apart: 'packages/machine/test/formal-cache-apart.node.test.ts',
			unseen: {}
		}
	},
	{
		name: 'Registry',
		code: ['packages/machine/src/registry.ts'],
		states: 18394,
		constants: { Owners: '{1, 2}', MaxAdds: '3' },
		invariants: ['HeldWhileOpen'],
		properties: ['InAddOrder', 'WalkSafe', 'SnapshotNow', 'NotCutShort', 'CopiesNothing'],
		liveness: [],
		bugs: [
			{
				name: 'add_to_ended',
				breaks: 'HeldWhileOpen',
				what: 'an add with an owner that already ended is held, and nothing ever lets it go'
			},
			{
				name: 'removal_noop',
				breaks: 'HeldWhileOpen',
				what: 'the removal add gave back does nothing, so the entry stays until its owner ends'
			},
			{
				name: 'end_takes_all',
				breaks: 'HeldWhileOpen',
				what: "an owner's end lets go every entry, its own and those of owners still open"
			},
			{
				name: 'walk_by_owner',
				breaks: 'InAddOrder',
				what: "a walk gives each owner's entries together, the owners in turn, so an older entry of the next owner comes after a newer one"
			},
			{
				name: 'walk_gives_removed',
				breaks: 'WalkSafe',
				what: 'a walk still gives an entry removed before the walk reached it'
			},
			{
				name: 'snap_stale',
				breaks: 'SnapshotNow',
				what: 'a removal leaves the kept snapshot as it was, so the next snapshot still holds the entry removed'
			},
			{
				name: 'snap_live',
				breaks: 'NotCutShort',
				what: 'a walk of a snapshot passes over an entry removed during the walk'
			},
			{
				name: 'snap_always_copies',
				breaks: 'CopiesNothing',
				what: 'snapshot() copies the entries again though nothing changed since the last'
			}
		],
		owes_nothing:
			"every step is the app's: an add, a removal, an owner's end and each step of a walk are each one synchronous call, so nothing is left in flight between steps",
		unread: {
			'RegistryPromise!KeyHolds': 'a keyed registry is KeyedRegistry: Registry models add()',
			'RegistryPromise!LastSetOrder': 'a keyed registry is KeyedRegistry: Registry models add()'
		},
		today: [],
		rig: {
			sizes: { Owners: '{1, 2}', MaxAdds: '2' },
			sizes_in_words: '{Owners} owners, {MaxAdds} adds',
			bug_sizes: { walk_by_owner: { MaxAdds: '3' } },
			rests: () => true,
			test: 'packages/machine/test/formal-registry.node.test.ts',
			apart: 'packages/machine/test/formal-registry-apart.node.test.ts',
			unseen: {}
		}
	},
	{
		name: 'KeyedRegistry',
		code: ['packages/machine/src/registry.ts'],
		states: 6484,
		constants: { Owners: '{1, 2}', Keys: '{1, 2}', MaxSets: '3' },
		invariants: ['KeyHolds', 'LastSetOrder'],
		properties: [],
		liveness: [],
		bugs: [
			{
				name: 'set_after_end',
				breaks: 'KeyHolds',
				what: 'a set with an owner that already ended replaces what the key held, and nothing ever lets it go'
			},
			{
				name: 'end_takes_key',
				breaks: 'KeyHolds',
				what: "an owner's end lets go every key it ever set, so a key set again by another owner since is lost"
			},
			{
				name: 'old_removal_takes_new',
				breaks: 'KeyHolds',
				what: 'the removal of a set the key has since replaced lets the newer definition go'
			},
			{
				name: 'reset_keeps_place',
				breaks: 'LastSetOrder',
				what: 'a key set again keeps its place in the order instead of moving to the back'
			}
		],
		owes_nothing:
			"every step is the app's: a set, a removal and an owner's end are each one synchronous call, so nothing is left in flight between steps",
		unread: {
			'RegistryPromise!HeldWhileOpen':
				'the entries of add() are Registry: KeyedRegistry models set()',
			'RegistryPromise!InAddOrder': 'the entries of add() are Registry: KeyedRegistry models set()',
			'RegistryPromise!WalkSafe': 'the entries of add() are Registry: KeyedRegistry models set()',
			'RegistryPromise!SnapshotNow':
				'the entries of add() are Registry: KeyedRegistry models set()',
			'RegistryPromise!NotCutShort':
				'the entries of add() are Registry: KeyedRegistry models set()',
			'RegistryPromise!CopiesNothing':
				'the entries of add() are Registry: KeyedRegistry models set()'
		},
		today: [],
		rig: {
			sizes: { Owners: '{1, 2}', Keys: '{1, 2}', MaxSets: '3' },
			sizes_in_words: '{Owners} owners, {Keys} keys, {MaxSets} sets',
			rests: () => true,
			test: 'packages/machine/test/formal-registry.node.test.ts',
			apart: 'packages/machine/test/formal-registry-apart.node.test.ts',
			unseen: {}
		}
	},
	{
		name: 'Policy',
		code: ['packages/machine/src/policy.ts'],
		states: 223,
		constants: { Attempts: '4', FirstWait: '0', LastWait: '2', Deadline: '7' },
		invariants: ['TriesCapped', 'TryAborted', 'LeftStale'],
		properties: ['WaitBefore', 'NoneAfterDeadline', 'Answers'],
		liveness: ['Answered'],
		bugs: [
			{
				name: 'wait_next_slot',
				breaks: 'WaitBefore',
				what: 'the wait after try n is the one the list holds for try n + 1, so the first wait is skipped'
			},
			{
				name: 'last_wait_zero',
				breaks: 'WaitBefore',
				what: 'past the end of the list the wait is 0 instead of its last one repeated'
			},
			{
				name: 'one_more_try',
				breaks: 'TriesCapped',
				what: 'the tries stop one past `attempts`'
			},
			{
				name: 'no_early_out',
				breaks: 'NoneAfterDeadline',
				what: 'a wait that ends at or past the deadline is still waited, so a try can start after the deadline'
			},
			{
				name: 'deadline_keeps_try',
				breaks: 'TryAborted',
				what: 'the deadline does not abort the try out, which goes on and may still answer'
			},
			{
				name: 'leave_waits',
				breaks: 'LeftStale',
				what: "the caller's signal does not end a wait between tries, so the next try still goes out"
			},
			{
				name: 'leave_times_out',
				breaks: 'Answers',
				what: "the caller's signal ends the tries with a TimeoutError instead of STALE"
			},
			{
				name: 'error_at_deadline',
				breaks: 'Answers',
				what: "a wait that would pass the deadline throws the last try's error instead of a TimeoutError, though tries were left"
			},
			{
				name: 'last_fail_unanswered',
				breaks: 'Answered',
				what: 'the last try failing ends the tries without throwing, so the caller waits for ever'
			},
			{
				name: 'wait_never_ends',
				breaks: DEADLOCK,
				what: 'the timer of a wait between tries is never set, so the tries never go on and never answer'
			}
		],
		today: [],
		rig: {
			sizes: { Attempts: '4', FirstWait: '0', LastWait: '2', Deadline: '7' },
			sizes_in_words:
				'{Attempts} tries, waits of {FirstWait} then {LastWait}, a deadline of {Deadline} ticks',
			rests: (s) => s.answer !== 'none',
			test: 'packages/machine/test/formal-policy.node.test.ts',
			apart: 'packages/machine/test/formal-policy-apart.node.test.ts',
			unseen: {
				wait_never_ends:
					'it leaves the design stuck: from where it forks no walk reaches a rest, so none can be drawn. Every wait between tries is walked on the main walks, and code that sets no timer for one is seen there'
			}
		}
	},
	{
		name: 'Queue',
		code: ['packages/machine/src/queue.ts'],
		states: 19394,
		constants: { Jobs: '{1, 2, 3}', Max: '1' },
		invariants: [
			'AtMostMax',
			'FirstComeFirstServed',
			'NoFreePlaceWhileWaiting',
			'NothingWaitsOnceClosed',
			'ThrowReported'
		],
		properties: ['StaleNeverStarts', 'PassedOverOnceDue', 'StartedUntouched'],
		liveness: ['WaiterServed', 'TimedWaiterServed'],
		fair_only_on: { TimedWaiterServed: 'Timers' },
		bugs: [
			{
				name: 'timer_never_fires',
				breaks: 'TimedWaiterServed',
				what: 'the timer armed for a waiting job with a deadline never fires, so while no holder releases the job waits past its deadline for ever'
			},
			{
				name: 'release_starts_due',
				breaks: 'PassedOverOnceDue',
				what: 'a release starts the next job in line although its deadline came, because the timer has not run yet'
			},
			{
				name: 'throw_keeps_place',
				breaks: 'NoFreePlaceWhileWaiting',
				what: 'a start that throws keeps its place, so the job pushed next waits with no place held'
			},
			{
				name: 'throw_stops_line',
				breaks: 'NoFreePlaceWhileWaiting',
				what: 'a start that throws gives its place back but ends the drain, so the jobs after it wait with a place free'
			},
			{
				name: 'throw_quiet',
				breaks: 'ThrowReported',
				what: 'a start that throws is not reported'
			},
			{
				name: 'cancel_started',
				breaks: 'StartedUntouched',
				what: 'cancel(job) of a started job makes it stale and hands its place on'
			},
			{
				name: 'release_twice',
				breaks: 'AtMostMax',
				what: 'a second release() of one place frees another place'
			},
			{
				name: 'lifo',
				breaks: 'FirstComeFirstServed',
				what: 'a freed place goes to the job pushed last'
			},
			{
				name: 'release_no_handoff',
				breaks: 'NoFreePlaceWhileWaiting',
				what: 'a release frees its place without starting the next job'
			},
			{
				name: 'cancel_keeps_place_in_line',
				breaks: 'StaleNeverStarts',
				what: 'a cancelled job is told it is stale but stays in line, and later starts'
			},
			{
				name: 'close_keeps_line',
				breaks: 'NothingWaitsOnceClosed',
				what: "the owner's close makes the waiting jobs stale but keeps them in line"
			},
			{
				name: 'release_keeps_place',
				breaks: DEADLOCK,
				what: 'a release with no job waiting keeps its place held, so the queue fills with places nobody holds'
			},
			{
				name: 'push_off_line',
				breaks: 'WaiterServed',
				what: 'a job that has to wait is told it waits but is never put in line, so no release reaches it'
			},
			{
				name: 'release_refused_while_waited',
				breaks: 'WaiterServed',
				what: 'a release() while jobs wait is refused, so the place is never handed on'
			}
		],
		today: [],
		rig: {
			sizes: { Jobs: '{1, 2}', Max: '1' },
			sizes_in_words: '{Jobs} jobs, {Max} place',
			rests: () => true,
			test: 'packages/machine/test/formal-queue.node.test.ts',
			apart: 'packages/machine/test/formal-queue-apart.node.test.ts',
			bug_sizes: {
				lifo: { Jobs: '{1, 2, 3}' },
				release_twice: { Jobs: '{1, 2, 3}' },
				throw_stops_line: { Jobs: '{1, 2, 3}' }
			},
			unseen: {
				timer_never_fires:
					'it only takes steps away (a deadline coming): the rig walks every step of the design, so code whose timer never fires differs on its own walks, where the timer runs',
				release_refused_while_waited:
					'it only takes steps away (a release while jobs wait): the rig walks every step of the design, so code that refuses the release differs on its own walks'
			}
		}
	},
	{
		name: 'QueueRules',
		code: ['packages/machine/src/queue.ts', 'packages/core/src/runtime/load-scheduler.ts'],
		states: 71249,
		constants: { Jobs: '{1, 2, 3}', Max: '2', WMax: '1', MaxYieldThrows: '1' },
		invariants: [
			'AtMostMax',
			'HoldingCounted',
			'WithinWindow',
			'WindowCounted',
			'ThrowReported',
			'YieldThrowReported',
			'DrainGoesOn',
			'RunningInStart'
		],
		properties: [
			'HigherFirst',
			'NotReadyPassedOver',
			'StepPerStart',
			'DeferredStart',
			'PostsOtherPlaces',
			'StaleNeverStarts',
			'DrainsAgain'
		],
		liveness: ['WaiterServed'],
		bugs: [
			{
				name: 'prio_ignored',
				breaks: 'HigherFirst',
				what: 'a pass starts the waiting jobs in the order pushed, whatever their priority'
			},
			{
				name: 'ties_reversed',
				breaks: 'HigherFirst',
				what: 'of two waiting jobs of the same priority, the one pushed last starts first'
			},
			{
				name: 'prio_read_at_push',
				breaks: 'HigherFirst',
				what: "a job's priority is read once, as it is pushed, so a raise never counts"
			},
			{
				name: 'not_ready_starts',
				breaks: 'NotReadyPassedOver',
				what: 'a pass starts a job that is not ready'
			},
			{
				name: 'not_ready_blocks',
				breaks: 'WaiterServed',
				what: 'a pass stops at a job that is not ready, so the ready jobs behind it wait until it is'
			},
			{
				name: 'window_ignored',
				breaks: 'WithinWindow',
				what: 'a pass starts a job its window holds although the window is full'
			},
			{
				name: 'throw_keeps_window',
				breaks: 'WindowCounted',
				what: "a start that throws gives its place back but stays counted in its window, so the window's next job never starts"
			},
			{
				name: 'max_ignored',
				breaks: 'AtMostMax',
				what: 'a pass starts a job although every place is held'
			},
			{
				name: 'throw_keeps_place',
				breaks: 'HoldingCounted',
				what: 'a start that throws keeps its place counted'
			},
			{
				name: 'throw_gives_back_twice',
				breaks: 'HoldingCounted',
				what: 'a start that releases its place and then throws gives the place back a second time'
			},
			{
				name: 'start_throw_quiet',
				breaks: 'ThrowReported',
				what: 'a start that throws is not reported'
			},
			{
				name: 'defer_ignored',
				breaks: 'DeferredStart',
				what: 'a push to an idle drain starts a job at once, in the step that pushed it'
			},
			{
				name: 'no_yield',
				breaks: 'StepPerStart',
				what: 'after a start the drain goes on to the next job in the same step, with no yield'
			},
			{
				name: 'pushed_in_start_starts',
				breaks: 'StepPerStart',
				what: "a start that pushes runs a drain of its own, so the job it pushed starts inside the first one's start"
			},
			{
				name: 'posts_none',
				breaks: 'PostsOtherPlaces',
				what: 'a step posts no steps for the other free places, so the jobs waiting for them start one task after another'
			},
			{
				name: 'cancelled_starts',
				breaks: 'StaleNeverStarts',
				what: 'a pass reads a cancelled job as still in line, and starts it'
			},
			{
				name: 'start_throw_stalls',
				breaks: 'RunningInStart',
				what: 'a start that throws leaves the drain marked as running, so no later push, release or recheck drains again'
			},
			{
				name: 'yield_throw_quiet',
				breaks: 'YieldThrowReported',
				what: 'a yield that throws is not reported'
			},
			{
				name: 'yield_throw_stalls',
				breaks: 'DrainGoesOn',
				what: 'a yield that throws leaves the drain waiting for a resume that never comes'
			},
			{
				name: 'rule_throw_stalls',
				breaks: 'DrainsAgain',
				what: 'a rule that throws leaves the drain marked as running, so no later push, release or recheck drains again'
			}
		],
		today: [],
		unread: {
			'QueuePromise!FirstComeFirstServed':
				'the line with more rules starts by priority and readiness, not first come (Queue checks it for the plain line)',
			'QueuePromise!NoFreePlaceWhileWaiting':
				'a job not ready, or whose window is full, waits while a place is free (Queue checks it for the plain line)',
			'QueuePromise!NeverStartsPastDeadline': 'no job here has a deadline (Queue checks deadlines)',
			'QueuePromise!LeavesOnlyByRelease': 'no started job is cancelled here (Queue checks it)',
			'QueuePromise!NothingWaitsOnceClosed':
				'Queue checks the owner closing; here it only ends the drain',
			'QueuePromise!Waits':
				'a waiting job here is held to end its wait by WhatStartedEnds, and by WaitsBehind behind a job passed over',
			'QueuePromise!Served': 'WaitsNoMore says it for the jobs behind one passed over',
			'QueuePromise!WaitsWithDeadline': 'no job here has a deadline (Queue checks deadlines)',
			'QueuePromise!ServedByDeadline': 'no job here has a deadline (Queue checks deadlines)'
		},
		rig: {
			sizes: { Jobs: '{1, 2}', Max: '2', WMax: '1', MaxYieldThrows: '1' },
			sizes_in_words:
				'{Jobs} jobs, {Max} places, a window of {WMax}, {MaxYieldThrows} yield that throws',
			rests: queue_rules_rests,
			test: 'packages/machine/test/formal-queue-rules.node.test.ts',
			apart: 'packages/machine/test/formal-queue-rules-apart.node.test.ts',
			bug_sizes: { max_ignored: { Jobs: '{1, 2, 3}' }, cancelled_starts: { Jobs: '{1, 2, 3}' } },
			unseen: {}
		}
	},
	{
		name: 'Outbox',
		code: ['packages/machine/src/outbox.ts', 'packages/machine/src/policy.ts'],
		states: 76946,
		constants: { Items: '{"a", "b", "c"}', Attempts: '2' },
		invariants: [
			'NothingDropped',
			'DoneMeansApplied',
			'AppliedOnce',
			'InPutOrder',
			'OneAtATime',
			'GivenUpOnce',
			'StartsAtOnce',
			'OneSendPerId',
			'GivenUpAtDeadline'
		],
		properties: [],
		liveness: ['EveryPutAnswered'],
		bugs: [
			{
				name: 'drop_on_fail',
				breaks: 'NothingDropped',
				what: 'a failed try with tries left is neither tried again nor given up'
			},
			{
				name: 'true_on_fail',
				breaks: 'DoneMeansApplied',
				what: 'a try the receiver did not apply resolves the put true'
			},
			{
				name: 'no_dedupe',
				breaks: 'AppliedOnce',
				what: 'the receiver applies a second copy of an id (a try whose reply was lost, sent again)'
			},
			{
				name: 'out_of_order',
				breaks: 'InPutOrder',
				what: 'the next send is the one put last'
			},
			{
				name: 'two_at_once',
				breaks: 'OneAtATime',
				what: 'a put with nothing in line starts at once even while another send is out'
			},
			{
				name: 'give_up_twice',
				breaks: 'GivenUpOnce',
				what: 'giveUp hears one send twice'
			},
			{
				name: 'unordered_waits',
				breaks: 'StartsAtOnce',
				what: 'without inOrder, a put while another send is out waits for it instead of starting at once'
			},
			{
				name: 'join_sends_again',
				breaks: 'OneSendPerId',
				what: 'a put of an id still out starts a second send of it'
			},
			{
				name: 'deadline_ignored',
				breaks: 'GivenUpAtDeadline',
				what: 'a send whose deadline came is not given up, and goes on trying'
			},
			{
				name: 'finish_keeps_line',
				breaks: DEADLOCK,
				what: 'a send that ends does not start the next one in line, so the line never moves'
			},
			{
				name: 'tries_start_over',
				breaks: 'EveryPutAnswered',
				what: 'a send that ran out of tries starts its tries over instead of giving up, so a put the receiver keeps refusing is never answered'
			}
		],
		today: [],
		rig: {
			sizes: { Items: '{"a", "b"}', Attempts: '2' },
			sizes_in_words: '{Items} items, {Attempts} tries',
			rests: () => true,
			test: 'packages/machine/test/formal-outbox.node.test.ts',
			apart: 'packages/machine/test/formal-outbox-apart.node.test.ts',
			bug_sizes: { out_of_order: { Items: '{"a", "b", "c"}' } },
			unseen: {
				no_dedupe:
					"the receiver is the rig's own (the app's side of the wire): it applies an id once and drops a second copy by construction, so only the rig's code, never the outbox's, could apply a copy twice"
			}
		}
	},
	{
		name: 'OutboxRetries',
		code: ['packages/machine/src/outbox.ts', 'packages/machine/src/policy.ts'],
		states: 27002,
		constants: { Items: '{"a", "b"}', Attempts: '2', MaxSends: '2' },
		invariants: ['KeptUntilEnd', 'OneAtATime', 'OneSendPerId', 'EachPutSends', 'TriesInAll'],
		properties: ['WaitsBeforeRetry', 'NoTryAfterDeadline'],
		liveness: [],
		bugs: [
			{
				name: 'kept_first_try',
				breaks: 'KeptUntilEnd',
				what: 'the work waitUntil is handed ends with the first try, so a platform may stop the instance while the send waits to be tried again'
			},
			{
				name: 'line_moves_on_wait',
				breaks: 'OneAtATime',
				what: 'with inOrder, a send that waits to be tried again lets the next in line start'
			},
			{
				name: 'join_restarts',
				breaks: 'OneSendPerId',
				what: 'a put of an id whose send waits to be tried again starts that send over'
			},
			{
				name: 'done_kept',
				breaks: 'EachPutSends',
				what: 'a put of an id whose send ended answers what that send ended with, and sends nothing'
			},
			{
				name: 'give_up_put_joins',
				breaks: 'EachPutSends',
				what: 'a put from giveUp of the id being given up joins the send that is ending: it answers false, and nothing is sent'
			},
			{
				name: 'one_try_more',
				breaks: 'TriesInAll',
				what: "a send is tried once more than its policy's tries"
			},
			{
				name: 'no_wait',
				breaks: 'WaitsBeforeRetry',
				what: 'a failed try with tries left is tried again at once, with no wait'
			},
			{
				name: 'wait_outlives_deadline',
				breaks: 'NoTryAfterDeadline',
				what: 'a deadline that comes while a send waits to be tried again does not end the wait, so a try goes out after the deadline'
			},
			{
				name: 'deadline_keeps_line',
				breaks: DEADLOCK,
				what: 'with inOrder, a send given up at its deadline while it waits does not start the next in line, so the line never moves'
			}
		],
		today: [],
		rig: {
			sizes: { Items: '{"a", "b"}', Attempts: '2', MaxSends: '1' },
			sizes_in_words:
				'{Items} items, {Attempts} tries, {MaxSends} send each ({bug:MaxSends}: `bug_sizes`)',
			rests: (s) => (s.ending as { who: string }).who === 'none',
			test: 'packages/machine/test/formal-outbox-retries.node.test.ts',
			apart: 'packages/machine/test/formal-outbox-retries-apart.node.test.ts',
			bug_sizes: { done_kept: { MaxSends: '2' }, give_up_put_joins: { MaxSends: '2' } },
			unseen: {}
		}
	},
	{
		name: 'Lock',
		code: ['packages/machine/src/lock.ts'],
		states: 10846,
		constants: { Owners: '{"o1", "o2", "o3"}', MaxTokens: '4', MaxAsks: '3' },
		invariants: [
			'Exclusive',
			'NoWaitWhileFree',
			'InOrderAsked',
			'TakeNullWhileHeld',
			'AbortedNeverGets'
		],
		properties: ['StaleFreeRefused'],
		liveness: ['WaiterServed'],
		bugs: [
			{
				name: 'take_while_held',
				breaks: 'TakeNullWhileHeld',
				what: 'take() while the lock is held gets a token instead of null'
			},
			{
				name: 'abort_keeps_ask',
				breaks: 'AbortedNeverGets',
				what: 'an acquire whose signal aborted is rejected but keeps its place in line, and later gets the lock'
			},
			{
				name: 'token_reused',
				breaks: 'Exclusive',
				what: 'seize() hands out the token already holding the lock, so two owners hold it'
			},
			{
				name: 'free_any',
				breaks: 'StaleFreeRefused',
				what: 'a free() with a token that lost the lock frees it from its new holder'
			},
			{
				name: 'free_no_handoff',
				breaks: 'NoWaitWhileFree',
				what: 'a free() with waiters leaves the lock free instead of handing it on'
			},
			{
				name: 'lifo',
				breaks: 'InOrderAsked',
				what: 'a free() hands the lock to the newest waiter'
			},
			{
				name: 'free_refused_while_waited',
				breaks: 'WaiterServed',
				what: "the holder's free() is refused while others wait, so the lock is never handed on"
			}
		],
		today: [],
		rig: {
			sizes: { Owners: '{"o1", "o2", "o3"}', MaxTokens: '3', MaxAsks: '3' },
			sizes_in_words:
				'{Owners} owners, {MaxTokens} takes or seizes, {MaxAsks} asks ({bug:MaxTokens}: `bug_sizes`)',
			bug_sizes: {
				take_while_held: { MaxTokens: '4' },
				abort_keeps_ask: { MaxTokens: '4' },
				token_reused: { MaxTokens: '4' },
				free_any: { MaxTokens: '4' },
				free_no_handoff: { MaxTokens: '4' },
				lifo: { MaxTokens: '4' }
			},
			rests: () => true,
			test: 'packages/machine/test/formal-lock.node.test.ts',
			apart: 'packages/machine/test/formal-lock-apart.node.test.ts',
			unseen: {
				free_refused_while_waited:
					"it only takes a step away (the holder's free while others wait), so the design with it takes no step the design without it does not: the rig walks every step of the design, so code that refuses that free differs on the rig's own walks, where the holder frees with waiters"
			}
		}
	},
	{
		name: 'Mailbox',
		code: ['packages/machine/src/mailbox.ts'],
		states: 252815,
		constants: { Handlers: '{1, 2, 3}', MaxWaits: '2' },
		invariants: [
			'OneTurn',
			'InOrderPosted',
			'NothingStuck',
			'SettledOnceClosed',
			'ThrowHeard',
			'AskAnswered'
		],
		properties: ['DroppedNeverRuns', 'JoinsAtTheBack', 'LateTakesNoTurn'],
		liveness: ['GetsItsTurn'],
		unread: {
			'MailboxPromise!AskRejects':
				'MailboxWaits checks it: a handler that fails after it began is that design’s, at two handlers',
			'MailboxPromise!RejectionHeard':
				'MailboxWaits checks it: a handler that fails after it began is that design’s, at two handlers'
		},
		bugs: [
			{
				name: 'post_runs_nested',
				breaks: 'OneTurn',
				what: 'a post during a turn runs at once, inside it'
			},
			{
				name: 'lifo',
				breaks: 'InOrderPosted',
				what: 'the turn goes to the newest job in the queue'
			},
			{
				name: 'end_no_drain',
				breaks: 'NothingStuck',
				what: 'a turn that ends does not hand the turn to the next job'
			},
			{
				name: 'close_keeps_waits',
				breaks: 'SettledOnceClosed',
				what: "the owner's close leaves handlers' waits out instead of giving them STALE"
			},
			{
				name: 'close_keeps_queue',
				breaks: 'DroppedNeverRuns',
				what: "the owner's close marks the queued handlers dropped but keeps them queued, so they run later"
			},
			{
				name: 'throw_ends_drain',
				breaks: 'NothingStuck',
				what: 'a queued handler that throws ends the drain, so the jobs queued after it never get the turn'
			},
			{
				name: 'throw_quiet',
				breaks: 'ThrowHeard',
				what: 'a queued handler that throws is not reported'
			},
			{
				name: 'ask_dropped_hangs',
				breaks: 'AskAnswered',
				what: 'an ask still queued when the owner closes is dropped and never answered, instead of answered STALE'
			},
			{
				name: 'late_wait_ends_turn',
				breaks: 'LateTakesNoTurn',
				what: 'a wait from a handler that already ended ends the turn of the handler holding it (#341)'
			},
			{
				name: 'end_keeps_turn',
				breaks: DEADLOCK,
				what: 'a handler that ends with jobs queued keeps the turn, so the queue never moves'
			},
			{
				name: 'resume_cuts_line',
				breaks: 'JoinsAtTheBack',
				what: 'a handler whose wait settled goes to the front of the queue, ahead of the jobs queued before it'
			},
			{
				name: 'busy_take_back_lost',
				breaks: 'GetsItsTurn',
				what: 'a handler whose wait settled while another handler holds the turn is never queued, so it never gets its turn back'
			}
		],
		today: [],
		rig: {
			sizes: { Handlers: '{1, 2}', MaxWaits: '1' },
			sizes_in_words: '{Handlers} handlers, {MaxWaits} wait each',
			rests: (s) =>
				s.holder === 0 &&
				(s.queue as unknown[]).length === 0 &&
				!(s.pc as string[]).includes('stale'),
			test: 'packages/machine/test/formal-mailbox.node.test.ts',
			apart: 'packages/machine/test/formal-mailbox-apart.node.test.ts',
			bug_sizes: {
				lifo: { Handlers: '{1, 2, 3}', MaxWaits: '0' },
				throw_ends_drain: { Handlers: '{1, 2, 3}', MaxWaits: '0' },
				resume_cuts_line: { Handlers: '{1, 2, 3}' },
				late_wait_ends_turn: { Handlers: '{1, 2, 3}', MaxWaits: '0' }
			},
			unseen: {}
		}
	},
	{
		name: 'MailboxWaits',
		code: ['packages/machine/src/mailbox.ts'],
		states: 35188,
		constants: { Handlers: '{1, 2}', MaxWaits: '2' },
		invariants: ['OneTurn', 'NothingStuck', 'SettledOnceClosed', 'RejectionHeard', 'AskAnswered'],
		properties: ['JoinsAtTheBack', 'OutsideWaitTakesNoTurn'],
		liveness: ['GetsItsTurn', 'WaitHeard'],
		unread: {
			'MailboxPromise!InOrderPosted':
				'Mailbox checks it, at three handlers: the waits here change no order a handler starts in',
			'MailboxPromise!DroppedNeverRuns':
				'Mailbox checks it, at three handlers: the waits here drop nothing the close does not drop there',
			'MailboxPromise!ThrowHeard':
				'Mailbox checks it, at three handlers: a throw as a handler starts goes as it goes there'
		},
		bugs: [
			{
				name: 'reject_skips_turn',
				breaks: 'OneTurn',
				what: 'a wait whose work rejects is heard at once, outside the turn, while another handler holds it'
			},
			{
				name: 'pass_ends_drain',
				breaks: 'NothingStuck',
				what: 'a queued wait of a handler whose code already ended ends the drain, so the jobs queued after it never get the turn'
			},
			{
				name: 'close_keeps_waits',
				breaks: 'SettledOnceClosed',
				what: "the owner's close leaves a handler's waits out, the one from outside its turn among them, instead of giving them STALE"
			},
			{
				name: 'reject_unheard',
				breaks: 'RejectionHeard',
				what: 'a posted handler that rejects is swallowed, not left an unhandled rejection'
			},
			{
				name: 'ask_reject_hangs',
				breaks: 'AskAnswered',
				what: 'an ask whose handler rejects is never answered, instead of rejecting with its error'
			},
			{
				name: 'resume_cuts_line',
				breaks: 'JoinsAtTheBack',
				what: 'a wait that settled goes to the front of the queue, ahead of the jobs queued before it'
			},
			{
				name: 'outside_wait_ends_turn',
				breaks: 'OutsideWaitTakesNoTurn',
				what: "a handler's second wait, from outside its turn (it is already waiting, or its code ended), ends the turn of the handler holding it (#341)"
			},
			{
				name: 'post_lost_when_busy',
				breaks: 'GetsItsTurn',
				what: 'a handler posted while a turn is held is marked queued but never put in the queue, so it never runs'
			},
			{
				name: 'busy_take_back_lost',
				breaks: 'WaitHeard',
				what: 'a wait that settled while another handler holds the turn is never queued, so its handler never hears it'
			},
			{
				name: 'reject_keeps_turn',
				breaks: DEADLOCK,
				what: 'a handler that rejects keeps the turn, so the queue never moves'
			},
			{
				name: 'ended_wait_takes_turn',
				breaks: DEADLOCK,
				what: 'a wait of a handler whose code already ended takes the turn when it is heard, and nothing ever ends that turn'
			}
		],
		today: [],
		rig: {
			sizes: { Handlers: '{1, 2}', MaxWaits: '1' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '{Handlers} handlers, {MaxWaits} turn wait each, 1 wait outside a turn',
			rests: (s) => s.holder === 0 && (s.queue as unknown[]).length === 0,
			test: 'packages/machine/test/formal-mailbox.node.test.ts',
			apart: 'packages/machine/test/formal-mailbox-apart.node.test.ts',
			bug_sizes: {},
			unseen: {
				resume_cuts_line:
					"at two handlers no queue holds a job ahead of a wait's: only one handler waits behind the one holding the turn, and its waits are heard together; three handlers is over a million states, too many to draw. Mailbox's rig tells the same bug apart at three handlers, on the same line of the code"
			}
		}
	},
	{
		name: 'RegionWake',
		code: [
			'packages/core/src/runtime/core.ts',
			'packages/core/src/runtime/hydrate-core.ts',
			'packages/core/src/runtime/load-scheduler.ts',
			'packages/core/src/runtime/render-catcher.ts',
			'packages/core/src/runtime/region-machines.ts',
			'packages/core/src/runtime/schedule.ts'
		],
		states: 275193,
		constants: {
			Regions: '{"r1", "r2"}',
			MaxVisits: '2',
			MaxLeaves: '2',
			MaxRenders: '1'
		},
		invariants: [
			'LiveInItsVisit',
			'WakesOnce',
			'EndsOnce',
			'LeftAtRest',
			'FailureSaid',
			'FailedHoldsNothing',
			'FailedKeepsMarkup',
			'MountsPaired'
		],
		properties: ['MountsOnPage'],
		liveness: ['WakeSettles'],
		app_calls: {
			call: 'call',
			failed: 'broke',
			page: 'dom',
			wake: 'wake',
			limits: {
				leave: 'left < MaxLeaves',
				navigate_away: 'left < MaxLeaves',
				put_back: 'life[r] # "detached" \\/ visit[r] < MaxVisits'
			},
			sizes: ['left', 'visit', 'life', 'renders']
		},
		bugs: [
			{
				name: 'no_stale_end',
				breaks: 'LiveInItsVisit',
				what: "a region's teardown leaves its wake's load going as its own, and the code mounts the island when it lands, off the page or in the region's next lifetime"
			},
			{
				name: 'late_asks_turn',
				breaks: 'LiveInItsVisit',
				what: "a load that lands after its region's lifetime ended is not checked STALE, so it asks for a turn and mounts the island in the region's next lifetime"
			},
			{
				name: 'mount_off_page',
				breaks: 'MountsOnPage',
				what: 'a component whose own code took its region off the page is kept live: the island is mounted off the page until its teardown lets it go'
			},
			{
				name: 'rearm_on_move',
				breaks: 'WakesOnce',
				what: 'a region moved out and back in one task arms its wake again, so its island mounts a second time in one lifetime'
			},
			{
				name: 'no_detached_check',
				breaks: 'EndsOnce',
				what: 'a teardown check does not ask whether the lifetime already ended, so a region taken off twice in one task tears down twice'
			},
			{
				name: 'teardown_keeps_wake',
				breaks: 'LeftAtRest',
				what: 'a teardown leaves the wake where it was, so a region off the page stays armed or awake'
			},
			{
				name: 'throw_unsaid',
				breaks: 'FailureSaid',
				what: 'a component that throws as it mounts fails its wake without saying so'
			},
			{
				name: 'broken_goes_cold',
				breaks: 'FailureSaid',
				what: 'a module that throws as it loads sends the wake back to cold without a word, as if nothing were wrong'
			},
			{
				name: 'effect_throw_ignored',
				breaks: 'FailureSaid',
				what: "a first effect that throws is not asked for: the wake goes awake as if it mounted, its island's markup gone"
			},
			{
				name: 'effect_throw_unsaid',
				breaks: 'FailureSaid',
				what: 'a first effect that throws fails its wake without saying so'
			},
			{
				name: 'effect_throw_keeps_island',
				breaks: 'FailedHoldsNothing',
				what: 'a first effect that throws fails its wake and leaves the island mounted'
			},
			{
				name: 'rerender_unsaid',
				breaks: 'FailureSaid',
				what: 'a later render that throws takes the island down without saying so'
			},
			{
				name: 'rerender_keeps_island',
				breaks: 'FailedHoldsNothing',
				what: 'a later render that throws fails the wake and leaves the island mounted'
			},
			{
				name: 'rerender_stays_awake',
				breaks: 'FailureSaid',
				what: 'a later render that throws is said and the island taken down, and the wake stays awake'
			},
			{
				name: 'left_throw_unsaid',
				breaks: 'FailureSaid',
				what: "a first effect or a later render that throws after its own code took its region off the page is never said: the teardown lets the island go before the region's boundary hands the throw on"
			},
			{
				name: 'failed_hydrate_wipes',
				breaks: 'FailedKeepsMarkup',
				what: "a component that throws on all three attempts leaves the region empty, as Svelte's client render cleared it, instead of the server markup a held click is replayed onto"
			},
			{
				name: 'failed_keeps_mount',
				breaks: 'MountsPaired',
				what: 'a wake that fails, or a later render that throws, tells regionFailed and never the regionUnmount its regionMount is owed, so a plugin pairing them keeps the region for ever'
			},
			{
				name: 'lost_turn',
				breaks: 'WakeSettles',
				what: 'taking a region off hands back its turn at once, so a region moved out and back while it waits for its turn waits for ever'
			},
			{
				name: 'throw_keeps_stack',
				breaks: DEADLOCK,
				what: 'a component that throws as it mounts leaves its turn held, so no other load, turn or teardown ever runs'
			},
			{
				name: 'slot_skips_stale',
				breaks: 'LeftAtRest',
				what: 'a downloads slot that comes after its region left is not checked STALE: the wake asks for its code all the same, for a lifetime that ended'
			},
			{
				name: 'slot_kept',
				breaks: 'LeftAtRest',
				what: 'a downloads slot that comes after its region left is never handed back, so the region holds a place of the line for ever'
			}
		],
		today: [],
		rig: {
			sizes: {
				Regions: '{"r1", "r2"}',
				MaxVisits: '2',
				MaxLeaves: '1',
				MaxRenders: '1'
			},
			sizes_in_words:
				'{Regions} regions, {MaxVisits} visits, {MaxLeaves} leave and {MaxRenders} render again in all',
			rests: (s) =>
				(s.call as { kind: string }).kind === 'none' &&
				!wake_pending(s) &&
				Object.values(s.late as ByRegion<unknown[]>).every((l) => l.length === 0) &&
				Object.values(s.late_slot as ByRegion<unknown[]>).every((l) => l.length === 0) &&
				Object.values(s.run as ByRegion<string>).every((r) => r !== 'slot'),
			test: 'packages/core/test/browser/formal-region-wake.test.ts',
			apart: 'packages/core/test/browser/formal-region-wake-apart.test.ts',
			bug_sizes: { no_detached_check: { MaxLeaves: '2', MaxRenders: '0' } },
			unseen: {
				throw_keeps_stack:
					'the rig gives each turn by hand, so a drain that would give no later turn is not one it sees (the model holds it, by DEADLOCK)'
			}
		}
	},
	{
		name: 'RegionHole',
		code: [
			'packages/core/src/runtime/core.ts',
			'packages/core/src/runtime/region-machines.ts',
			'packages/core/src/server/view.ts'
		],
		states: 15917,
		constants: {
			Addresses: '{"a1", "a2"}',
			MaxVisits: '2',
			MaxFetches: '3',
			MaxTries: '2',
			MaxArrivals: '1'
		},
		invariants: [
			'NoRetryOverAnswer',
			'LeftAtRest',
			'FailureTold',
			'FailsOnlyUnanswered',
			'ViewPerVisitor',
			'SeenDedupes'
		],
		properties: ['ForIt', 'OnlyAnAnswerChangesIt', 'ToldOnlyItsOwn', 'RestsOnlyForItsAddress'],
		liveness: ['Settles'],
		bugs: [
			{
				name: 'late_paints',
				breaks: 'ForIt',
				what: "a fetch that lands after the hole left, or after it was re-minted at another address, paints its answer: an old lifetime's or an old address's answer on screen"
			},
			{
				name: 'fail_shows_fallback',
				breaks: 'OnlyAnAnswerChangesIt',
				what: 'a refetch that fails with an answer on screen puts the fallback back'
			},
			{
				name: 'retry_over_answer',
				breaks: 'NoRetryOverAnswer',
				what: 'a fetch that fails with an answer on screen waits to retry anyway'
			},
			{
				name: 'twin_keeps_retry',
				breaks: 'NoRetryOverAnswer',
				what: 'an answer from a twin lands while the hole waits to retry, and the retry is not called off'
			},
			{
				name: 'leave_keeps_retry',
				breaks: 'LeftAtRest',
				what: 'a hole that leaves the page while it waits to retry keeps waiting'
			},
			{
				name: 'retry_timer_lost',
				breaks: 'Settles',
				what: "a failed fetch waits for the page's try, but the page's wait never ends (no try, no give-up), so the hole waits for ever"
			},
			{
				name: 'fail_untold',
				breaks: 'FailureTold',
				what: 'a hole out of tries fails without a word'
			},
			{
				name: 'stale_told',
				breaks: 'ToldOnlyItsOwn',
				what: 'a fetch that fails after the hole left, or was re-minted, still says its failure'
			},
			{
				name: 'refusal_fails_answer',
				breaks: 'FailsOnlyUnanswered',
				what: 'a refetch refused with an answer on screen fails the hole and tells holeFailed, though its answer came (#3044)'
			},
			{
				name: 'refused_keeps_fetching',
				breaks: DEADLOCK,
				what: 'a refused answer leaves the hole fetching with no fetch out, so it never fails or retries'
			},
			{
				name: 'put_back_retry_lost',
				breaks: 'Settles',
				what: "a hole put back with an old address's answer, whose fetch failed, is not tried again when the page's try comes: it stays retrying (#3066)"
			},
			{
				name: 'repaint_ends_hole',
				breaks: 'RestsOnlyForItsAddress',
				what: "a put-back repaint of an old address's answer moves a failed or retrying hole to idle (#3060)"
			},
			{
				name: 'view_in_capability',
				breaks: 'ViewPerVisitor',
				what: "the view id is minted into the hole's capability as the page renders, so every visitor a stored copy of the page is served to sends the same one (#82)"
			},
			{
				name: 'seen_dropped',
				breaks: 'SeenDedupes',
				what: "the hole's capability carries no `seen`, so its view counts again every vary its document already counted"
			}
		],
		today: [],
		unread: {
			'HolePromise!RefusalStays':
				"a refusal stays at its address only until a caller hears it (frame-store.ts `ensure`, #1752): every fetch here is the hole's own, heard by it or called off with it, so none stays; the page's early start, which nobody heard yet, is test/browser/early-holes.test.ts's"
		},
		rig: {
			sizes: {
				Addresses: '{"a1", "a2"}',
				MaxVisits: '2',
				MaxFetches: '3',
				MaxTries: '3',
				MaxArrivals: '1'
			},
			sizes_in_words:
				'{Addresses} addresses, {MaxVisits} visits, {MaxFetches} fetches, {MaxTries} tries, {MaxArrivals} arrival',
			rests: (s) =>
				s.current === 0 &&
				s.hole !== 'retrying' &&
				!(s.repaint as boolean) &&
				Object.values(s.fetch as Record<string, { state: string }>).every((f) => f.state !== 'out'),
			test: 'packages/core/test/browser/formal-region-hole.test.ts',
			apart: 'packages/core/test/browser/formal-region-hole-apart.test.ts',
			unseen: {
				retry_timer_lost:
					"the rig gives the page's try by hand, so a page whose try never comes is not one it sees (the model holds it, by Settles)",
				view_in_capability:
					"the hole's capability is the server's mint, which the rig writes itself, and the runtime sends what it holds: the view id stays out of it on the server (test/hole-seen.test.ts › a hole minted on a page that read no keyed vary carries the capability it did before), and the view the server takes is the browser's header (test/view.test.ts › a hole's view leaves out the varies its capability's seen names, and carries the browser's view id)",
				seen_dropped:
					"the hole's `seen` is in the capability the server mints, which the rig writes itself: held by test/hole-seen.test.ts › a hole minted after a keyed read carries seen, signed, and its view leaves those varies out"
			}
		}
	},
	{
		name: 'LiveTick',
		code: [
			'packages/core/src/runtime/live-program.ts',
			'packages/core/src/runtime/core.ts',
			'packages/core/src/runtime/frame-store.ts'
		],
		states: 25558,
		constants: {
			Addresses: '{"a1", "a2"}',
			MaxData: '2',
			MaxStamps: '4',
			MaxVisits: '2',
			MaxIslands: '1'
		},
		invariants: ['ShowsItsValue', 'ListensWhereItShows'],
		properties: ['KeepsNewest'],
		liveness: ['Settles'],
		bugs: [
			{
				name: 'live_url_kept',
				breaks: 'ListensWhereItShows',
				what: 'a static value at another address stays in its visit: it keeps listening at its first address and never listens at the new one, so a refresh of the old address paints over the new region and the new one never updates (#3067)'
			},
			{
				name: 'order_shared',
				breaks: 'ShowsItsValue',
				what: "what is on screen keeps one order for every address, so a value at another address with an older data version, or its answers, are dropped as older than the old address's answer"
			},
			{
				name: 'old_listener_kept',
				breaks: 'ListensWhereItShows',
				what: 'a static value at another address listens at the new one, but the subscription at the old one is not ended with the old visit'
			},
			{
				name: 'leave_keeps_listener',
				breaks: 'ListensWhereItShows',
				what: 'a static region taken off the page keeps its visit, so its subscription outlives it'
			},
			{
				name: 'island_keeps_listener',
				breaks: 'ListensWhereItShows',
				what: "an interactive value after a static one keeps the static visit's subscription, so a refresh of the old address morphs over the island"
			},
			{
				name: 'tick_unordered',
				breaks: 'KeepsNewest',
				what: 'a static value paints its own HTML without comparing its order, over a newer answer at its address'
			},
			{
				name: 'put_back_forgets',
				breaks: 'ShowsItsValue',
				what: 'a region put back on the page does not take its last value again: it listens nowhere and shows what it showed when it left'
			},
			{
				name: 'island_never_mounts',
				breaks: 'Settles',
				what: "an island's code lands, but the region hydrating it never mounts it: it stays hydrating"
			}
		],
		today: [],
		rig: {
			sizes: {
				Addresses: '{"a1", "a2"}',
				MaxData: '2',
				MaxStamps: '2',
				MaxVisits: '2',
				MaxIslands: '1'
			},
			sizes_in_words:
				'{Addresses} addresses, {MaxData} data versions, {MaxStamps} stamps, {MaxVisits} visits, {MaxIslands} island',
			rests: (s) => s.code !== 'asked',
			test: 'packages/core/test/browser/formal-live-tick.test.ts',
			apart: 'packages/core/test/browser/formal-live-tick-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'PageRetry',
		code: ['packages/core/src/runtime/hole-retries.ts'],
		states: 30095,
		constants: { N: '3', Attempts: '3', Budget: '2' },
		invariants: ['BudgetOnlyForFailed', 'CountsOnlyWhatWasSent', 'LetGoTogether'],
		properties: [],
		liveness: ['Settles'],
		bugs: [
			{
				name: 'left_keeps_spend',
				breaks: 'BudgetOnlyForFailed',
				what: "a try whose holes all hand it back keeps its spend of the page's budget, so tries that sent nothing use it up"
			},
			{
				name: 'left_counts_try',
				breaks: 'CountsOnlyWhatWasSent',
				what: "a try whose holes all hand it back still counts as one of the policy's tries, so the page gives its holes up after fewer real tries"
			},
			{
				name: 'give_up_one',
				breaks: 'LetGoTogether',
				what: 'the page gives up only the first waiting hole, and the rest wait on a calm page'
			},
			{
				name: 'answer_frees_lone_only',
				breaks: 'Settles',
				what: "the try's answer lets only the lone holes ask, and the holes that ride a batch wait for ever"
			},
			{
				name: 'try_timer_lost',
				breaks: DEADLOCK,
				what: "the page's wait sets no timer, so the try is never made and its holes wait for ever"
			}
		],
		today: [],
		rig: {
			sizes: { N: '2', Attempts: '3', Budget: '3' },
			sizes_in_words: '{N} holes, {Attempts} tries, a budget of {Budget}',
			rests: () => true,
			test: 'packages/core/test/formal-page-retry.test.ts',
			apart: 'packages/core/test/formal-page-retry-apart.test.ts',
			unseen: {
				try_timer_lost:
					"it only takes the page's try away, so the design with it takes no step the design without it does not: the rig compares the page's timer at every step (one while it waits), so code that set none differs on the rig's own walks"
			}
		}
	},
	{
		name: 'IslandCodeLoad',
		code: [
			'packages/core/src/runtime/entry-locations.ts',
			'packages/core/src/runtime/import-again.ts'
		],
		states: 306806,
		constants: { N: '2', MaxAsks: '2', Rounds: '2', MaxDeploys: '2' },
		invariants: [
			'OtherBuildOnlyNamed',
			'FailsOnlyWhenHurt',
			'ReloadOnlyWhenBroken',
			'ReloadSaidOnce',
			'FreshUrl',
			'RoundsHearTheirRead'
		],
		properties: [],
		liveness: ['Settles'],
		bugs: [
			{
				name: 'jumps_unasked',
				breaks: 'OtherBuildOnlyNamed',
				what: "after a deploy, an island loads the current build's file without its own file failing first and without reading the map: it runs the new build's code on the old build's page, its own file never asked for"
			},
			{
				name: 'gone_not_recovered',
				breaks: 'FailsOnlyWhenHurt',
				what: "a file the server answered 404 for fails the island at once: it never reads the current build's map, and an island whose page outlived its build stays as its server HTML"
			},
			{
				name: 'gone_reads_stuck',
				breaks: 'ReloadOnlyWhenBroken',
				what: 'a retry the server answered 404 for reads as a file that came and still failed: the page says it needs a reload though no file it imports failed'
			},
			{
				name: 'reload_said_each',
				breaks: 'ReloadSaidOnce',
				what: 'each file that gets stuck says the page needs a reload again, where one reload loads them all'
			},
			{
				name: 'attempt_reused',
				breaks: 'FreshUrl',
				what: "each retry asks under the first retry's URL, which the browser keeps failed once it failed: a file is never asked for again"
			},
			{
				name: 'head_drops_read',
				breaks: 'RoundsHearTheirRead',
				what: "an island that finds the file its map named gone lets the map go, and with it the read another island has out: that island's round reads as an unreadable map, so it waits a round more, and in its last round fails (#3077)"
			},
			{
				name: 'last_round_waits',
				breaks: 'Settles',
				what: "an island whose map could not be read in the rollover's last round waits for another round instead of failing: while the map stays unreadable it never wakes or fails"
			},
			{
				name: 'gone_target_fails',
				breaks: 'FailsOnlyWhenHurt',
				what: 'a file the map named whose import is gone (a later deploy took it) fails its island at once: it never asks whether the file is gone, so the map is not read again, and an island the build current now would wake stays as its server HTML (#3078)'
			},
			{
				name: 'reload_said_at_stuck',
				breaks: 'ReloadOnlyWhenBroken',
				what: "an island's file that gets stuck says the page needs a reload at once, before the island's recovery reads the map: an old build's file that still answers with a 200 it cannot run is asked for again, gets stuck, says so, and then the island wakes on the current build's file (#3180's review)"
			},
			{
				name: 'cut_retry_stuck',
				breaks: 'ReloadOnlyWhenBroken',
				what: "a retry whose body broke after its head came reads as its own file come and still failed, a dependency's failure: the file is stuck though no file it imports failed, its island fails, and the page says it needs a reload"
			}
		],
		today: [
			{
				bug: 'cut_retry_stuck',
				issue: 3181,
				note: "a timing entry cannot tell a body cut mid-stream from a whole body whose dependency failed: both have the head's status (Chromium and Firefox), so two cuts in a row read as stuck"
			}
		],
		rig: {
			sizes: { N: '2', MaxAsks: '2', Rounds: '2', MaxDeploys: '1' },
			sizes_in_words:
				'{N} islands, {MaxAsks} asks, {Rounds} rounds, {MaxDeploys} deploy ({bug:MaxDeploys}: `bug_sizes`)',
			bug_sizes: { gone_target_fails: { MaxAsks: '1', MaxDeploys: '2' } },
			rests: island_code_load_rests,
			test: 'packages/core/test/formal-island-code-load.test.ts',
			apart: 'packages/core/test/formal-island-code-load-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'HydrateDrain',
		code: ['packages/core/src/runtime/schedule.ts'],
		states: 2041,
		constants: { N: '2' },
		invariants: ['LeftHoldsNoTurn'],
		properties: ['OnePerTask', 'ViewportFirst'],
		liveness: ['Served'],
		bugs: [
			{
				name: 'two_per_task',
				breaks: 'OnePerTask',
				what: 'a drain gives every waiting turn in one task'
			},
			{
				name: 'rest_first',
				breaks: 'ViewportFirst',
				what: 'a drain gives a turn out of the viewport while one in it waits'
			},
			{
				name: 'leave_keeps_turn',
				breaks: 'LeftHoldsNoTurn',
				what: 'a region that leaves keeps its turn waiting, and gets it off the page'
			},
			{
				name: 'hold_forever',
				breaks: 'Served',
				what: 'a drain that waits for a snapshot or a viewport load sets no timer, so the turn waits for ever unless the app moves something'
			},
			{
				name: 'ask_no_drain',
				breaks: DEADLOCK,
				what: 'a turn asked for queues no drain, so it waits with nothing to give it'
			}
		],
		today: [],
		rig: {
			sizes: { N: '2' },
			sizes_in_words: '{N} regions',
			rests: () => true,
			test: 'packages/core/test/formal-hydrate-drain.test.ts',
			apart: 'packages/core/test/formal-hydrate-drain-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'KeptFacts',
		code: ['packages/core/src/server/kept-facts.ts', 'packages/core/src/server/render-page.ts'],
		states: 60015,
		constants: {
			Visitors: '{"v1", "v2"}',
			Writers: '{"v1", "v2"}',
			MaxWrites: '1',
			MaxViews: '1',
			Keep: '2'
		},
		invariants: [
			'OwnVisitor',
			'ItsVersion',
			'FromAnswered',
			'OnlyKeptRoutes',
			'NoWriteSince',
			'WithinKeep',
			'ByTheTable',
			'HitsWhenKept'
		],
		properties: [],
		liveness: [],
		owes_nothing:
			'a store the requests read and write: every step is a request the app sends (a page render, a write, a hole) or time passing, and nothing it starts waits on the store',
		bugs: [
			{
				name: 'by_version_alone',
				breaks: 'OwnVisitor',
				what: "facts are kept by their page version alone, so a visitor who asks with another visitor's version gets that visitor's facts"
			},
			{
				name: 'by_visitor_alone',
				breaks: 'ItsVersion',
				what: 'facts are kept by visitor alone, so a hole that carries one version gets the facts of another'
			},
			{
				name: 'keeps_error',
				breaks: 'FromAnswered',
				what: "a page that answered with an error status keeps its facts, so its holes render the error page's data"
			},
			{
				name: 'keeps_universal',
				breaks: 'OnlyKeptRoutes',
				what: "a page on a route a universal load can change keeps its facts, so a hole's page.data depends on which instance answered"
			},
			{
				name: 'keeps_in_dev',
				breaks: 'OnlyKeptRoutes',
				what: 'a page on a route the build does not know (dev) keeps its facts'
			},
			{
				name: 'no_move_at_begin',
				breaks: 'NoWriteSince',
				what: "a write does not put its browser's kept facts out of date as it begins, so a hole while it runs gets facts from before it"
			},
			{
				name: 'no_move_at_end',
				breaks: 'NoWriteSince',
				what: "a write does not put its browser's kept facts out of date as it ends, so facts a page render kept while it ran outlive it"
			},
			{
				name: 'keeps_too_long',
				breaks: 'WithinKeep',
				what: 'facts are kept one tick past the keep time'
			},
			{
				name: 'remote_reads',
				breaks: 'ByTheTable',
				what: 'a remote call rendering for the page reads kept facts'
			},
			{
				name: 'batch_never_hits',
				breaks: 'HitsWhenKept',
				what: 'the holes of a batch never read kept facts, even when every one carries the version a page view kept, so each batch looks its page up'
			},
			{
				name: 'write_moves_all',
				breaks: 'HitsWhenKept',
				what: "a write puts every browser's kept facts out of date, so one visitor's form post makes every other visitor's holes look their page up"
			}
		],
		today: [],
		rig: {
			sizes: { Visitors: '{"v1"}', Writers: '{"v1"}', MaxWrites: '1', MaxViews: '1', Keep: '1' },
			sizes_in_words:
				'{Visitors} visitor, {MaxWrites} write, {MaxViews} page view, a keep of {Keep} tick',
			rests: (s) =>
				Object.values(s.render as Record<string, { at: string }>).every((r) => r.at === 'none') &&
				Object.values(s.write as Record<string, string>).every((w) => w === 'idle'),
			test: 'packages/core/test/formal-kept-facts.test.ts',
			apart: 'packages/core/test/formal-kept-facts-apart.test.ts',
			bug_sizes: {
				by_version_alone: { Visitors: '{"v1", "v2"}', MaxWrites: '0' },
				write_moves_all: { Visitors: '{"v1", "v2"}' }
			},
			unseen: {}
		}
	},
	{
		name: 'RenderCache',
		code: ['packages/core/src/server/render-cache.ts'],
		states: 33674,
		constants: { Sessions: '{"v1", "v2"}', MaxCalls: '3', Max: '2', Ttl: '1' },
		invariants: [
			'OwnKey',
			'RendersOwn',
			'NeverShared',
			'OneInFlight',
			'NeverKept',
			'SharedAlike',
			'StopsWhenAllLeft',
			'KeptOnlyNamed',
			'OwnVariant',
			'Bounded',
			'WithinTtl',
			'Told'
		],
		properties: ['Joins', 'LeastRecentFirst', 'HitsWhenKept'],
		liveness: ['Settles'],
		bugs: [
			{
				name: 'no_session_in_key',
				breaks: 'OwnKey',
				what: "the key leaves the visitor's session out, so a visitor with no session is served a render made for one with a session"
			},
			{
				name: 'dynamic_joins',
				breaks: 'RendersOwn',
				what: 'a dynamic call joins the render in flight for its key, so it gets the render of another call'
			},
			{
				name: 'dynamic_kept',
				breaks: 'NeverShared',
				what: "a dynamic call's render is kept, so a later cached call is served it"
			},
			{
				name: 'second_render',
				breaks: 'OneInFlight',
				what: 'a cached call for a key that is rendering opens a second flight, so two renders of one key run while calls wait on each'
			},
			{
				name: 'rendering_alone',
				breaks: 'Joins',
				what: 'a cached call for a key that is rendering runs its own render instead of joining'
			},
			{
				name: 'keeps_null',
				breaks: 'NeverKept',
				what: 'a render that gave no HTML is kept, so later calls get nothing without rendering'
			},
			{
				name: 'keeps_failure',
				breaks: 'NeverKept',
				what: 'a render that threw is kept, so later calls fail without rendering'
			},
			{
				name: 'joiner_spared',
				breaks: 'SharedAlike',
				what: 'a render that throws fails the call it ran for, and the calls that joined it get no HTML instead of its failure'
			},
			{
				name: 'first_leave_stops',
				breaks: 'StopsWhenAllLeft',
				what: "the first call that leaves aborts the render's signal, while other calls still wait on it"
			},
			{
				name: 'never_stops',
				breaks: 'StopsWhenAllLeft',
				what: "the render's signal never aborts once every call left, so a render nobody waits on runs on"
			},
			{
				name: 'keeps_personal_anon',
				breaks: 'KeptOnlyNamed',
				what: 'a render that read the visitor (a cookie, a flag) under a key with no session is kept, so the next visitor with no session gets that variant'
			},
			{
				name: 'joiner_takes_variant',
				breaks: 'OwnVariant',
				what: "a visitor with no session who joined a render that read another visitor gets that visitor's variant"
			},
			{
				name: 'keeps_over',
				breaks: 'Bounded',
				what: 'a render heavier than the whole cache is kept'
			},
			{
				name: 'unbounded',
				breaks: 'Bounded',
				what: 'nothing is let go for room, so the cache grows past its bound'
			},
			{
				name: 'evicts_newest',
				breaks: 'LeastRecentFirst',
				what: 'past the bound, the most recently used entry goes, not the least'
			},
			{
				name: 'memo_ignored',
				breaks: 'HitsWhenKept',
				what: 'a cached call for a key kept renders again instead of returning the memo'
			},
			{
				name: 'keeps_forever',
				breaks: 'WithinTtl',
				what: 'an entry stays past its ttl, so a call is served a render older than the ttl'
			},
			{
				name: 'over_told_miss',
				breaks: 'Told',
				what: 'the call whose render was too heavy to keep is told `miss` (rendered and stored), though nothing was stored'
			},
			{
				name: 'alone_fail_untold',
				breaks: 'Told',
				what: 'a call whose own render, alone (a dynamic hole, or one that joined a render that read another visitor), throws and its `report` is never called, though the JSDoc says `none` covers a failed render'
			},
			{
				name: 'joiners_forgotten',
				breaks: 'Settles',
				what: 'a render that ends answers the call it ran for and none of the calls that joined it, and its flight stays, so they and every later call for its key wait for ever'
			}
		],
		today: [],
		rig: {
			sizes: { Sessions: '{"v1"}', MaxCalls: '2', Max: '2', Ttl: '1' },
			sizes_in_words: '{Sessions} session and none, {MaxCalls} calls, a cache of {Max} renders',
			rests: (s) =>
				Object.values(s.st as Record<string, string>).every(
					(x) => x !== 'waiting' && x !== 'alone'
				),
			test: 'packages/core/test/formal-render-cache.test.ts',
			apart: 'packages/core/test/formal-render-cache-apart.test.ts',
			bug_sizes: {
				unbounded: { Sessions: '{"v1", "v2"}', MaxCalls: '3' },
				evicts_newest: { Sessions: '{"v1", "v2"}', MaxCalls: '3' }
			},
			unseen: {}
		}
	},
	{
		name: 'FlagDecide',
		code: [
			'packages/flags/src/session.ts',
			'packages/flags/src/model.ts',
			'packages/flags/src/stored.ts',
			'packages/flags/src/instance.ts'
		],
		// 24364 (was 25732) since a forward chain never reads `og-exp` (§16.1): the states it lost
		// had a chain carry a value and read an override at once.
		states: 24364,
		constants: { Visitors: '{"k1", "k2"}', MaxReqs: '2', MaxReads: '2' },
		invariants: [
			'FirstAnswerWins',
			'DeclaredOnly',
			'Sticky',
			'NoIdNoSplit',
			'DecidesOnce',
			'AskedOnce',
			'LocalNeverSkipped',
			'FallsBack',
			'NotedWithValue',
			'PersistedAtAnswer',
			'SentOnce',
			'LaneIndependentOfLoadOrder',
			'HoldoutWins',
			'ScheduleWins'
		],
		properties: [],
		liveness: ['DecisionComes'],
		fair_only_on: { DecisionComes: 'Timers' },
		bugs: [
			{
				name: 'override_ignored',
				breaks: 'FirstAnswerWins',
				what: 'an override the gate allows is not honored, so the read gets what the carried value, the adapters or the floor say'
			},
			{
				name: 'ungated',
				breaks: 'FirstAnswerWins',
				what: 'an override is honored for a request the gate refuses, so any visitor can switch a variant on from the URL'
			},
			{
				name: 'vendor_over_carried',
				breaks: 'FirstAnswerWins',
				what: "a vendor's answer outranks the value a hop carried from the root, so one visitor sees two variants across a federation mount"
			},
			{
				name: 'typo_invents',
				breaks: 'DeclaredOnly',
				what: 'a variant the member does not declare, from an override or a vendor, becomes the answer'
			},
			{
				name: 'not_sticky',
				breaks: 'Sticky',
				what: "a visitor's split depends on the request, so the same visitor lands in another variant on a later chain"
			},
			{
				name: 'nobody_split',
				breaks: 'NoIdNoSplit',
				what: 'a visitor with no id is hashed into a bucket like one with an id, so nobody gets a treatment'
			},
			{
				name: 'decides_again',
				breaks: 'DecidesOnce',
				what: 'a later read of a chain decides again instead of returning the memo, so two reads of one chain disagree'
			},
			{
				name: 'second_asks_again',
				breaks: 'AskedOnce',
				what: 'a later read of a chain asks the vendor again'
			},
			{
				name: 'stored_skipped_when_spent',
				breaks: 'LocalNeverSkipped',
				what: 'a spent budget skips the stored adapter too, so a slow vendor re-buckets a stored visitor'
			},
			{
				name: 'late_applies',
				breaks: 'FallsBack',
				what: "a vendor that answers after its timeout has its answer kept, so the chain's memo and what it keeps disagree"
			},
			{
				name: 'notes_first_only',
				breaks: 'NotedWithValue',
				what: "only a chain's first read notes the member's vary, so a render that reads a memoized member is shared as if it read nothing"
			},
			{
				name: 'override_keyed',
				breaks: 'NotedWithValue',
				what: 'an override decision is noted with its value, so a QA variant is keyed and reaches a cache'
			},
			{
				name: 'recorded_at_read',
				breaks: 'PersistedAtAnswer',
				what: '`og-a` is written as the read decides, not at the answer, so a read after the headers left changes state no answer can send'
			},
			{
				name: 'records_kept_out',
				breaks: 'PersistedAtAnswer',
				what: "a holdout's or a layer's control is recorded in `og-a`, so a visitor kept out stays out after a ramp or a holdout change would admit them"
			},
			{
				name: 'override_unsent',
				breaks: 'SentOnce',
				what: 'a read an override decided sends no exposure'
			},
			{
				name: 'sends_each_read',
				breaks: 'SentOnce',
				what: 'every read sends an exposure as it reads, before the view and once per read'
			},
			{
				name: 'lanes_from_registry',
				breaks: 'LaneIndependentOfLoadOrder',
				what: "a layer's lanes are drawn over the members the process has loaded, so a process that has not loaded the other member gives its lanes away and two processes decide one visitor apart (#94)"
			},
			{
				name: 'stored_before_holdout',
				breaks: 'HoldoutWins',
				what: "the stored entry answers a held visitor's query, so raising a holdout leaves its recorded visitors in their treatments (#95)"
			},
			{
				name: 'stored_past_end',
				breaks: 'ScheduleWins',
				what: 'the schedule is checked below the adapters, so an ended experiment keeps answering its stored and vendor arms'
			},
			{
				name: 'failure_hangs',
				breaks: DEADLOCK,
				what: 'a vendor that throws leaves its read waiting for ever, so the request is never answered'
			},
			{
				name: 'deadline_never_fires',
				breaks: 'DecisionComes',
				what: "the vendor's timeout never fires, so a vendor that never answers holds its read for ever"
			}
		],
		today: [],
		rig: {
			sizes: { Visitors: '{"k1", "k2"}', MaxReqs: '1', MaxReads: '1' },
			sizes_in_words: '{Visitors} visitors and nobody, {MaxReqs} chain of {MaxReads} read',
			rests: (s) => !s.waiting && s.call !== 'out' && s.call !== 'late' && s.timer !== 'set',
			test: 'packages/flags/test/formal-flag-decide.test.ts',
			apart: 'packages/flags/test/formal-flag-decide-apart.test.ts',
			bug_sizes: {
				decides_again: { Visitors: '{"k1"}', MaxReads: '2' },
				second_asks_again: { Visitors: '{"k1"}', MaxReads: '2' },
				notes_first_only: { Visitors: '{"k1"}', MaxReads: '2' },
				not_sticky: { Visitors: '{"k1"}', MaxReqs: '2' },
				stored_skipped_when_spent: { Visitors: '{"k1"}', MaxReqs: '2' },
				stored_before_holdout: { Visitors: '{"k1"}', MaxReqs: '2' }
			},
			unseen: {
				deadline_never_fires:
					"it only takes a step away (the vendor's timeout never fires), so no walk of its graph has a step the design without it lacks, and none can tell it. The main walks fire the timeout at the design's `TimesOut`, and code whose timer never fired would leave its read waiting there"
			}
		}
	},
	{
		name: 'PageLookup',
		code: ['packages/core/src/server/render-page.ts', 'packages/core/src/server/page-facts.ts'],
		states: 479,
		constants: { N: '3', Max: '2' },
		invariants: [
			'AtMostMax',
			'PlacesAreLoads',
			'WaitsOnlyWhenFull',
			'NoneWaitsStuck',
			'GivenUpAborts',
			'OnlyGivenUpAborts'
		],
		properties: ['MissesAtOnce'],
		liveness: ['Settles', 'PlaceComesBack'],
		fair_only_on: { Settles: 'Timers', PlaceComesBack: 'Timers' },
		bugs: [
			{
				name: 'deadline_frees_place',
				breaks: 'AtMostMax',
				what: "a lookup that gives up frees its load's place at once, so a new load starts while the given-up one still runs"
			},
			{
				name: 'end_keeps_place',
				breaks: 'PlacesAreLoads',
				what: 'a page load that ends keeps its place, so the process has fewer places with every load'
			},
			{
				name: 'no_handoff',
				breaks: 'WaitsOnlyWhenFull',
				what: 'a freed place is not handed to the lookup waiting in line, which waits on beside a free place'
			},
			{
				name: 'give_up_no_abort',
				breaks: 'GivenUpAborts',
				what: "a lookup that gives up leaves its data request running unaborted, so the page's loads never hear it"
			},
			{
				name: 'abort_on_answer',
				breaks: 'OnlyGivenUpAborts',
				what: 'a lookup that was answered aborts its data request too'
			},
			{
				name: 'abort_on_failure',
				breaks: 'OnlyGivenUpAborts',
				what: 'a lookup whose page load failed aborts its data request, though it never gave up'
			},
			{
				name: 'stuck_queues',
				breaks: 'MissesAtOnce',
				what: 'with every place held by a given-up load, a new lookup still waits in line for its whole deadline'
			},
			{
				name: 'stuck_keeps_line',
				breaks: 'NoneWaitsStuck',
				what: 'a lookup already in line when every place becomes stuck waits out its own deadline, while a new one misses at once'
			},
			{
				name: 'no_deadline',
				breaks: 'Settles',
				what: 'a lookup sets no deadline, so while its page load hangs the render waits for ever'
			},
			{
				name: 'no_write_off',
				breaks: 'PlaceComesBack',
				what: 'a given-up load that never ends is never written off, so its place is lost for good'
			}
		],
		today: [],
		rig: {
			sizes: { N: '3', Max: '1' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '{N} lookups, {Max} place (and 2, 2), each walk twice',
			rests: () => true,
			test: 'packages/core/test/formal-page-lookup.test.ts',
			apart: 'packages/core/test/formal-page-lookup-apart.test.ts',
			unseen: {
				no_deadline:
					"it only takes the deadline's step away, and a request that ends takes the same steps, so the design with it takes no step the design without it does not: the rig compares each lookup's deadline timer at every step (one while it loads, the line's while it waits), so code that set none differs on the rig's own walks",
				no_write_off:
					"it only takes the write-off's step away, so the design with it takes no step the design without it does not: the rig compares each load's write-off timer at every step (one while it runs or holds its place given up), so code that set none differs on the rig's own walks"
			}
		}
	},
	{
		name: 'DevServers',
		code: [
			'packages/compiler/src/vite/index.ts',
			'packages/compiler/src/dev-bridge.ts',
			'packages/compiler/src/vite/session.ts'
		],
		states: 62885,
		constants: { Plugins: '{"p1", "p2"}', S: '3', MaxBuilds: '2' },
		invariants: [
			'OwnKey',
			'LateKey',
			'BridgeWhileOpen',
			'ClosedReadsNothing',
			'NeverAnother',
			'HoldsNow',
			'RefusedUnresolved',
			'ReachesEveryOpen'
		],
		properties: [],
		liveness: [],
		owes_nothing:
			"a registry of open dev servers and the bridges they hold: every step is Vite's (a config, a resolve, a server opened or closed, a load, a watcher event) or a request's read, each answered in its own step, and nothing it starts waits on the plugin",
		bugs: [
			{
				name: 'newest_always',
				breaks: 'OwnKey',
				what: "a load runs on the newest open server of its plugin, never the one holding its environment, so an older open server's module reads the newest one's bridge"
			},
			{
				name: 'late_reads_nothing',
				breaks: 'LateKey',
				what: 'a late load for a closed server writes no key, though its plugin still serves an open server, so its module reads nothing'
			},
			{
				name: 'late_oldest',
				breaks: 'LateKey',
				what: 'a late load for a closed server writes the key of the oldest open server its plugin serves, not the newest'
			},
			{
				name: 'one_key_per_root',
				breaks: 'BridgeWhileOpen',
				what: "every dev server of a root shares one bridge key, so a restart's old server closing takes the new server's bridge with it"
			},
			{
				name: 'bridge_outlives',
				breaks: 'ClosedReadsNothing',
				what: "a closing server leaves its bridge behind, so its modules still read the plugin's compiler after it closed"
			},
			{
				name: 'any_plugin',
				breaks: 'NeverAnother',
				what: "the registry of open servers is one for the process, so a late load of one ogygia() runs on another ogygia()'s newest server and reads its compiler"
			},
			{
				name: 'compiler_at_open',
				breaks: 'HoldsNow',
				what: 'a bridge reads the compiler its plugin held as the server opened, so a config resolved again later is never read'
			},
			{
				name: 'unresolved_reads_open',
				breaks: 'RefusedUnresolved',
				what: "a read while its plugin's config runs again answers the compiler its plugin held as the server opened, where the session order refuses it"
			},
			{
				name: 'reload_heard_only',
				breaks: 'ReachesEveryOpen',
				what: "a deleted island entry's full reload goes only to the server that heard it, so another open server of the plugin keeps the deleted island"
			},
			{
				name: 'reload_any_plugin',
				breaks: 'ReachesEveryOpen',
				what: "a deleted island entry's full reload goes to every open dev server of the process, another ogygia()'s too"
			}
		],
		today: [],
		rig: {
			sizes: { Plugins: '{"p1"}', S: '2', MaxBuilds: '1' },
			sizes_in_words: '{Plugins} plugin, {S} servers, {MaxBuilds} build',
			rests: () => true,
			test: 'packages/compiler/test/formal-dev-servers.test.ts',
			apart: 'packages/compiler/test/formal-dev-servers.test.ts',
			bug_sizes: {
				compiler_at_open: { MaxBuilds: '2' },
				unresolved_reads_open: { MaxBuilds: '2' },
				late_oldest: { S: '3' },
				any_plugin: { Plugins: '{"p1", "p2"}', MaxBuilds: '2' },
				reload_any_plugin: { Plugins: '{"p1", "p2"}', MaxBuilds: '2' }
			},
			unseen: {}
		}
	},
	{
		name: 'ImageBuildEnd',
		code: ['packages/image/src/vite/build-end.ts', 'packages/image/src/vite/index.ts'],
		states: 1597,
		constants: { MaxBuilds: '2', MaxEdits: '1' },
		invariants: [
			'EndsBeforePublish',
			'ShipsNoMissing',
			'NoLaterPublish',
			'FailsLastHook',
			'NoneOwedOnRebuild',
			'OwedFailureSaid',
			'RebuildGoesOn',
			'LateOnlyRebuild',
			'NamesFound',
			'ToldShort'
		],
		properties: ['NoHookEndsAnother'],
		liveness: ['EndReturns'],
		bugs: [
			{
				name: 'shared_output',
				breaks: 'ShipsNoMissing',
				what: "two app builds on one builder share one output folder, so the first one's adapter publishes the second one's pages while they still hold its mark (#2241)"
			},
			{
				name: 'open_ends_last',
				breaks: 'ShipsNoMissing',
				what: "a new app build's first hook drops the end the one before still owes, so that build's last hook runs none and its adapter publishes its marked pages"
			},
			{
				name: 'close_skips_owed',
				breaks: 'EndsBeforePublish',
				what: 'the last hook resolves without running the end its app build owes, so the adapter runs before any file is made'
			},
			{
				name: 'failure_swallowed',
				breaks: 'FailsLastHook',
				what: 'the last hook resolves though the end it ran failed, so the build goes on to the adapter'
			},
			{
				name: 'close_current',
				breaks: 'NoHookEndsAnother',
				what: "an app build's last hook ends the app build that started last, not its own, so an older build's last hook takes a newer one's end"
			},
			{
				name: 'other_write_unheard',
				breaks: 'NoLaterPublish',
				what: "on Kit 2, another plugin's failed writeBundle keeps the end from running and nothing removes the marked pages, so under watch a later rebuild that fails to compile publishes them again (#2249)"
			},
			{
				name: 'restart_skips_owed',
				breaks: 'NoneOwedOnRebuild',
				what: "a watch rebuild starts without running the end its app build still owes, so the rebuild's own end is kept as owed in its place"
			},
			{
				name: 'owed_failure_unsaid',
				breaks: 'OwedFailureSaid',
				what: 'an owed end that a watch rebuild runs and that fails is never said (image_owed_end)'
			},
			{
				name: 'restart_failure_throws',
				breaks: 'RebuildGoesOn',
				what: "an owed end that a watch rebuild runs and that fails fails the rebuild's start, so the rebuild stops"
			},
			{
				name: 'late_never',
				breaks: 'LateOnlyRebuild',
				what: "a Kit 3 watch rebuild's end is not told it is late, so it clears the names its pages find the build's files by"
			},
			{
				name: 'kit2_late',
				breaks: 'LateOnlyRebuild',
				what: 'a Kit 2 watch rebuild, whose prerender comes before its end, is told its end is late'
			},
			{
				name: 'names_cleared_late',
				breaks: 'NamesFound',
				what: "a late end gets no names of the app build's earlier ends, so its pages cannot find the files they made"
			},
			{
				name: 'short_never',
				breaks: 'ToldShort',
				what: 'a new app build is never told that the one before stopped short of its end, so that one keeps its run'
			},
			{
				name: 'close_never_settles',
				breaks: 'EndReturns',
				what: 'the last hook never settles once the end it ran returns, so the build never reaches the adapter'
			}
		],
		today: [
			{
				bug: 'shared_output',
				issue: 2241,
				note: 'assumed from Kit\'s behavior, not held to the code: the rig\'s Kit has one output folder by construction, and the real BuildEnd cannot change the outcome. Only the first symptom of #2241 is shown; the other (Kit empties the output folder when a build starts, so a build fails with "Prerendering failed") is not modelled'
			},
			{
				bug: 'other_write_unheard',
				issue: 2249,
				note: "only the later-rebuild (watch) half of #2249 is shown: the plant removes marked pages under watch only, so without watch it changes nothing, and no property holds the issue's headline (two marked files from a build that exits 1, and a failed image that is not said). Assumed from Kit's behavior, not held to the code: the rig's Kit hears nothing from another plugin's failed writeBundle (its `other` does nothing), and the real BuildEnd cannot change the outcome"
			}
		],
		rig: {
			sizes: { MaxBuilds: '2', MaxEdits: '1' },
			sizes_in_words: '{MaxBuilds} app builds, {MaxEdits} edit',
			rests: image_build_rests,
			test: 'packages/image/test/formal-image-build-end.test.ts',
			apart: 'packages/image/test/formal-image-build-end-apart.test.ts',
			unseen: {
				close_never_settles:
					'it leaves the design stuck at Lands: from where it forks no walk reaches a rest, so none can be drawn. The main walks catch it: after `lands`, the rig\'s `hook_differs` fails with "has not settled" for code whose last hook never settles'
			}
		}
	},
	{
		name: 'ContentCollection',
		code: ['packages/content/src/collection-base.ts'],
		states: 898,
		constants: { MaxVisits: '2', MaxEdits: '1', MaxFaults: '1', MaxFails: '1' },
		invariants: [
			'RunsOnce',
			'NeverKept',
			'SubscribedFirst',
			'DropSaid',
			'EndStops',
			'ClosesOnReplace'
		],
		properties: ['NeverBack'],
		liveness: ['CatchesUp', 'ReadSettles'],
		bugs: [
			{
				name: 'init_each_start',
				breaks: 'RunsOnce',
				what: "each start runs the source's init again, though an earlier one returned"
			},
			{
				name: 'init_failure_kept',
				breaks: 'NeverKept',
				what: "a source's init that throws is kept, so every later read fails without trying again"
			},
			{
				name: 'start_failure_kept',
				breaks: 'NeverKept',
				what: 'a first read that throws is kept as the start, so the next read fails without reading again'
			},
			{
				name: 'late_subscribe',
				breaks: 'SubscribedFirst',
				what: 'the collection subscribes only once its first read landed, so a change made during that read is never heard'
			},
			{
				name: 'drop_unsaid',
				breaks: 'DropSaid',
				what: 'a dropped connection, or a read again that fails, is never said (content_live_source_failed)'
			},
			{
				name: 'end_reconnects',
				breaks: 'EndStops',
				what: 'an iterable that ends is taken as a drop, so the collection subscribes again'
			},
			{
				name: 'dispose_keeps_connection',
				breaks: 'ClosesOnReplace',
				what: 'a collection a newer run of its module replaced keeps its live connection open'
			},
			{
				name: 'dispose_keeps_retry',
				breaks: 'ClosesOnReplace',
				what: 'a collection a newer run of its module replaced keeps its retry wait, so it subscribes again later'
			},
			{
				name: 'change_ignored',
				breaks: 'CatchesUp',
				what: 'a change the live connection answers is taken without reading the source again'
			},
			{
				name: 'no_reread_on_reconnect',
				breaks: 'CatchesUp',
				what: 'a dropped connection opens again without reading the whole source, so what changed while it was down is lost'
			},
			{
				name: 'gives_up',
				breaks: 'CatchesUp',
				what: 'a read again after a drop that fails stops the retries, so the collection never follows its source again'
			},
			{
				name: 'stale_lands',
				breaks: 'NeverBack',
				what: "a read of a visit that a newer run of its module ended writes the catalog after the newer visit's read, so the collection keeps an older version than its source with nothing left to fix it (#2917)"
			},
			{
				name: 'init_failure_hangs',
				breaks: 'ReadSettles',
				what: 'a read waiting on an init that throws is never answered'
			},
			{
				name: 'retry_never_fires',
				breaks: DEADLOCK,
				what: "a dropped connection's retry wait never ends, so the collection stops following for good"
			}
		],
		today: [],
		rig: {
			sizes: { MaxVisits: '2', MaxEdits: '1', MaxFaults: '1', MaxFails: '1' },
			sizes_in_words:
				'{MaxVisits} visits, {MaxEdits} edit, {MaxFaults} drop or end, {MaxFails} failure',
			rests: content_collection_rests,
			test: 'packages/content/test/formal-content-collection.test.ts',
			apart: 'packages/content/test/formal-content-collection-apart.test.ts',
			unseen: {
				retry_never_fires:
					'it only takes the retry’s step away: the design with it planted takes no step the design without it does not, so no walk forks from it. The main walks catch it: after each step the rig compares the timers the code holds with the design’s'
			}
		}
	},
	{
		name: 'BatchStream',
		code: [
			'packages/core/src/runtime/frame-nav.ts',
			'packages/core/src/runtime/frame-store.ts',
			'packages/core/src/server/stream-regions.ts'
		],
		states: 123,
		constants: { MaxSlots: '2' },
		invariants: [
			'NeverRejects',
			'LetsGo',
			'GivenUp',
			'Answer',
			'OwnSlot',
			'LateDropped',
			'ClosedDropped',
			'DoneLast'
		],
		properties: [],
		liveness: ['BatchSettles', 'ReaderSettles'],
		bugs: [
			{
				name: 'broke_rejects',
				breaks: 'NeverRejects',
				what: "a body that breaks off as the batch reads it rejects the batch's promise, instead of resolving it"
			},
			{
				name: 'abort_strands',
				breaks: 'LetsGo',
				what: 'a batch called off as its page ends leaves the parts it did not carry promised, so their holes wait on a batch that is over'
			},
			{
				name: 'stall_strands',
				breaks: 'LetsGo',
				what: 'a batch that stalls leaves the parts it did not carry promised, so their holes wait on a batch that is over'
			},
			{
				name: 'sending_never_stalls',
				breaks: 'GivenUp',
				what: 'a request whose answer never comes is waited for past the stall deadline, so its holes stay on their fallback'
			},
			{
				name: 'missed_empty',
				breaks: 'Answer',
				what: 'a part the batch did not carry answers its hole with an empty answer, instead of STALE (its own fetch)'
			},
			{
				name: 'error_misses',
				breaks: 'Answer',
				what: 'a server error or a 429 to the whole batch misses every part, so each hole asks on its own at once instead of waiting for the page’s try (#2371)'
			},
			{
				name: 'refused_fails',
				breaks: 'Answer',
				what: 'a refusal that is no server error (a 404, a redirect away) fails every part, so the holes wait for a retry instead of asking on their own'
			},
			{
				name: 'no_len_frame',
				breaks: 'OwnSlot',
				what: 'an answer that carries a `</template>` of its own is framed plainly, so the parcel it forges for another slot is written there'
			},
			{
				name: 'wrong_slot',
				breaks: 'OwnSlot',
				what: "a parcel is written at another reserved hole's address than its own slot's"
			},
			{
				name: 'late_written',
				breaks: 'LateDropped',
				what: 'a parcel the network still holds when the batch stalls is written as it ends'
			},
			{
				name: 'late_enqueued',
				breaks: 'ClosedDropped',
				what: 'a render that settles after the stream was cancelled writes its parcel into the closed stream (which throws)'
			},
			{
				name: 'done_early',
				breaks: 'DoneLast',
				what: 'the done mark goes out when the first call settles, so the parts still rendering are missed and fetched again on their own'
			},
			{
				name: 'no_done_mark',
				breaks: 'BatchSettles',
				what: 'the server never sends the done mark, so the batch reads until it stalls'
			},
			{
				name: 'hears_never',
				breaks: 'ReaderSettles',
				what: 'a part the batch wrote is landed but its joined hole is never answered'
			}
		],
		today: [],
		rig: {
			sizes: { MaxSlots: '2' },
			sizes_in_words: '{MaxSlots} holes in one batch',
			rests: batch_stream_rests,
			test: 'packages/core/test/formal-batch-stream.test.ts',
			apart: 'packages/core/test/formal-batch-stream-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'LateStream',
		code: [
			'packages/router/src/stream.ts',
			'packages/router/src/router.ts',
			'packages/core/src/server/view.ts'
		],
		states: 3678,
		constants: { MaxYields: '2', MaxRegions: '2' },
		invariants: [
			'EndsWithRequest',
			'NothingAfterEnd',
			'NotAskedAfter',
			'Heard',
			'Carded',
			'OwnPart',
			'Drained',
			'TailLast',
			'ExposedAfterRead'
		],
		properties: [],
		liveness: ['SourceEnds'],
		bugs: [
			{
				name: 'left_open',
				breaks: 'EndsWithRequest',
				what: 'a request that ends while its page streams leaves the body open: nothing more is written and it never closes, so a reader of it waits for ever'
			},
			{
				name: 'writes_after_stop',
				breaks: 'NothingAfterEnd',
				what: 'a late region that settles after the stream stopped is still written into it'
			},
			{
				name: 'asks_after_stop',
				breaks: 'NotAskedAfter',
				what: 'after the visitor leaves, the page generator is asked for more chunks: each layer that holds it asks its source for the next before it hears the stop'
			},
			{
				name: 'fell_unheard',
				breaks: 'Heard',
				what: 'a page generator that throws after the stream stopped is an unhandled rejection when its throw comes up a next that a layer asked for before its yield and no wait holds, which ends a Node server that runs with the default `--unhandled-rejections=throw`'
			},
			{
				name: 'throw_no_card',
				breaks: 'Carded',
				what: 'a page generator that throws while its page streams puts no error card in the page slot'
			},
			{
				name: 'reject_blank',
				breaks: 'OwnPart',
				what: 'a late region whose promise rejects, or whose value cannot bake, fills its slot with html, not its error card'
			},
			{
				name: 'throw_ends_all',
				breaks: 'Drained',
				what: "any throw in the chunk path ends the whole stream, so every late region still pending is dropped and its slot keeps its fallback for good: a page generator that throws, or a late region whose value cannot bake (`stream_yield_invalid` rejects the race, so the page slot gets the card and that region's own slot gets none)"
			},
			{
				name: 'nest_dropped',
				breaks: 'Drained',
				what: 'a region registered inside a late region is never taken, so the stream closes with its slot unfilled'
			},
			{
				name: 'no_tail',
				breaks: 'TailLast',
				what: 'the stream closes without the tail (`</body></html>`)'
			},
			{
				name: 'never_ended',
				breaks: 'SourceEnds',
				what: 'after the visitor leaves, the page generator is held at its next yield and never ended, so its `finally` (a cursor closed, say) never runs'
			},
			{
				name: 'exposed_at_shell',
				breaks: 'ExposedAfterRead',
				what: 'the view counts the read set as the shell goes out, so a flag a late region or a later page chunk read is never exposed'
			}
		],
		today: [],
		rig: {
			sizes: { MaxYields: '1', MaxRegions: '2' },
			sizes_in_words: '{MaxYields} page chunk, {MaxRegions} late regions',
			rests: late_stream_rests,
			test: 'packages/router/test/formal-late-stream.test.ts',
			apart: 'packages/router/test/formal-late-stream-apart.test.ts',
			bug_sizes: { writes_after_stop: { MaxYields: '2' } },
			unseen: {
				asks_after_stop:
					'it forks at the stop itself, which shows nothing (where the stop waits is no output), and the walk from there to a rest ends the page with a throw, which asks nothing. The rig walks every step of the design, so code that asks the page after the stop differs on its own walks, at the first page chunk after it (the page began one chunk more than the design). Walking it at two page chunks (`MaxYields: 2`) tells it apart no better'
			}
		}
	},
	{
		name: 'VaryTree',
		code: [
			'packages/core/src/server/vary-store.ts',
			'packages/core/src/server/vary-commit.ts',
			'packages/core/src/server/vary-plan.ts'
		],
		// 83783 since a take-back outlives its ticket: a put still out at the ticket's 2x bound
		// lands, and the second evict runs after it (#3240).
		states: 83783,
		constants: { MaxReqs: '3', Cap: '2', Ttl: '2', MaxTime: '2', Shares: 'TRUE' },
		invariants: [
			'NeverWrongLeaf',
			'LeafOwnsResource',
			'JoinsItsWalk',
			'OnceUnderLag',
			'Once',
			'ExpiredReplaced',
			'WritesBounded',
			'NoCascade',
			'NoGraftAfterClear',
			'SettledAfterPuts',
			'StreamedLeafHasAllReads',
			'NoJoinerWaits',
			'RendersBounded',
			'CutNeverKept',
			'CommitFenced',
			'UnprovedSaid',
			'WithinTtl',
			'LetGoFresh',
			'Stored'
		],
		properties: [],
		liveness: ['EventuallyHits'],
		bugs: [
			{
				name: 'join_serves_opener',
				breaks: 'NeverWrongLeaf',
				what: "a joiner of a flight is served the opener's entry as it is, without walking its own values over the flight's entries, so a visitor of another value gets the opener's variant"
			},
			{
				name: 'leaf_by_path',
				breaks: 'NeverWrongLeaf',
				what: "a leaf is keyed by the resource's path alone, not by the values of its walk, so every value's leaf is one key and a visitor is served another value's page"
			},
			{
				name: 'remote_id_collides',
				breaks: 'LeafOwnsResource',
				what: "two resources' ids share a backend key (a 32-bit id), so a walk reads the other resource's leaf and serves it as its own (#134)"
			},
			{
				name: 'flight_by_key',
				breaks: 'JoinsItsWalk',
				what: 'the flight is keyed by the resource alone, not by its walk so far, so a request joins the render of another value vector and waits on a render it cannot use'
			},
			{
				name: 'rewalk_reads_store',
				breaks: 'OnceUnderLag',
				what: "a joiner walks again over the store instead of the flight's own entries first, so on a backend whose reads lag it misses the completed put and renders the same value vector again (#74)"
			},
			{
				name: 'written_from_read',
				breaks: 'Once',
				what: "a leaf's `written` is its render's start, not its put time, so a render that overlapped it but began later replaces it with `ifOlderThan`"
			},
			{
				name: 'expired_leaf_kept',
				breaks: 'ExpiredReplaced',
				what: 'a leaf is written only where no entry is (`ifAbsent`), so a leaf past its end but kept by the backend blocks every write, and the page renders on every request from then on (postrender #101)'
			},
			{
				name: 'joiners_unbounded',
				breaks: 'WritesBounded',
				what: "a joiner released at a streamed opener's headers takes a ticket past the cap, so without an atomic compare more writers of one key write than its cap lets run"
			},
			{
				name: 'whole_tree_rewrite',
				breaks: 'NoCascade',
				what: 'the tree is one entry that a commit rewrites whole, so writing its node drops the leaves of the other values (flags review-1 #8)'
			},
			{
				name: 'expired_render_reevicts',
				breaks: 'NoCascade',
				what: 'a render that outlived its ttl is evicted again though it wrote nothing, taking every leaf of the resource out and purging the edges (#158)'
			},
			{
				name: 'rate_refusal_reevicts',
				breaks: 'NoCascade',
				what: "a put the backend refused knowing it wrote nothing (`false` at the key's write rate, or `NotWritten`) is counted as may-have-written, so its commit evicts the leaf the other writer just stored (review-7 #144)"
			},
			{
				name: 'retract_checked_late',
				breaks: 'NoGraftAfterClear',
				what: 'a leaf is held against a retracting ticket only when its read answers, so a request that came after an evict answered, whose read was sent during the take-back and landed on the stale write, is served it once the take-back ended (#2920)'
			},
			{
				name: 'fence_checked_before_puts_only',
				breaks: 'NoGraftAfterClear',
				what: 'the commit checks its fence before its puts and not after them, so an evict that ran while they were out leaves the old leaf stored (#143, #2921)'
			},
			{
				name: 'put_after_evict_during_stream',
				breaks: 'NoGraftAfterClear',
				what: 'a ticket is fenced by its flight alone, so a streamed opener whose flight landed at its headers stores the page from before an evict that came during its tail (#143)'
			},
			{
				name: 'reevict_unfanned',
				breaks: 'NoGraftAfterClear',
				what: "the commit's evict again goes to the backend alone, not through `evicted`, so an edge that filled from the stale leaf between the put and the evict keeps it (#146)"
			},
			{
				name: 'mark_compared_by_clock',
				breaks: 'NoGraftAfterClear',
				what: "the evict mark is compared with the ticket's start by time, so an evict from a process whose clock runs behind does not fence a render in one whose clock runs ahead (F29)"
			},
			{
				name: 'mark_after_backend_evict',
				breaks: 'NoGraftAfterClear',
				what: 'the backend evicts before the mark and the local fence move, so a ticket that read the old mark commits after the backend forgot the page, and its old page stays'
			},
			{
				name: 'tags_after_put',
				breaks: 'NoGraftAfterClear',
				what: "a leaf's vary tag is added after its put was issued, so no stored leaf carries `og.v.` and a kill switch's evict by vary misses it (review-6 #136)"
			},
			{
				name: 'flights_dropped_before_mark',
				breaks: 'LetGoFresh',
				what: 'an evict drops the flights before it marks and bumps the fence, so a joiner it lets go opens a ticket with the stamp from before the evict'
			},
			{
				name: 'settle_before_put',
				breaks: 'SettledAfterPuts',
				what: "the flight is answered with the commit's entries as its puts are issued, so a joiner is served them before they resolved"
			},
			{
				name: 'streamed_leaf_head_reads',
				breaks: 'StreamedLeafHasAllReads',
				what: "a streamed page is keyed on the reads made before its headers left, so a vary read after the head is missing from its leaf's keys and one copy is served across its values"
			},
			{
				name: 'streamed_joiner_waits',
				breaks: 'NoJoinerWaits',
				what: "the flight stays out until a streamed opener's render ends, so its joiners wait out the whole stream (#139)"
			},
			{
				name: 'opener_skips_cap',
				breaks: 'RendersBounded',
				what: "the cap is checked only for a released joiner, so a visitor who arrives after a streamed opener's headers left finds no flight and opens another render past the cap (review-6 #135)"
			},
			{
				name: 'stream_count_leaks',
				breaks: 'RendersBounded',
				what: "a ticket's running count is given back at its settle as well as at its end, so the count runs below the renders running and the cap lets more through (F31, #157)"
			},
			{
				name: 'left_kept',
				breaks: 'CutNeverKept',
				what: 'a render whose visitor left is settled as if whole, so a cut page is stored (#144)'
			},
			{
				name: 'commit_unguarded',
				breaks: 'CommitFenced',
				what: 'the commit body holds the backend, not `CommitIO`, so after its task timed out it still issues its puts (#151, #153, #154)'
			},
			{
				name: 'unproved_commit_silent',
				breaks: 'UnprovedSaid',
				what: 'a commit that fails before any put says nothing, so a failing backend or etag is never seen (#162)'
			},
			{
				name: 'aged_from_put',
				breaks: 'WithinTtl',
				what: "a leaf's end counts from its put, not from when its render read its data, so a slow render is served past its ttl (F30)"
			},
			{
				name: 'expiry_by_native_ttl',
				breaks: 'WithinTtl',
				what: "a read trusts the backend's own ttl instead of the entry's `expires`, so a leaf kept for the backend's minimum is served past its end (review-6 #137)"
			},
			{
				name: 'fresh_during_clear',
				breaks: 'Stored',
				what: "a ticket made while an evict of its resource runs counts as fresh, so it stores a page rendered after the evict began, and the evict's backend step, landing after the put, takes it out"
			},
			{
				name: 'fresh_during_takeback',
				breaks: 'Stored',
				what: "a ticket counts as fresh while another ticket of its resource is taking a stale write back, so it stores its page, and that ticket's evict again takes it out"
			},
			{
				name: 'reevict_skips_fence',
				breaks: 'Stored',
				what: "the commit's evict again goes to the backend and the edges alone, not through the evict's fence and flights, so another ticket open at that moment stores its page as fresh and the second evict again takes it out"
			},
			{
				name: 'takeback_ends_with_ticket',
				breaks: 'NoGraftAfterClear',
				what: "the take-back is its ticket's: at the ticket's 2x bound it evicts again and lets its page go with a put still out, so the put lands after the last evict and the page from before a clear is kept (#3240)"
			},
			{
				name: 'final_miss_unstored',
				breaks: 'EventuallyHits',
				what: 'a final miss (a vary its owner could not recompute yet) renders and stores nothing, so that visitor misses for ever (#81)'
			},
			{
				name: 'stale_blocks_graft',
				breaks: 'EventuallyHits',
				what: "an old build's node counts as present, so after a deploy no node is written and the new build's leaves are never reached (#57)"
			},
			{
				name: 'shares_unlike',
				breaks: 'NeverWrongLeaf',
				what: "a shared render (the region render cache's) answers the calls waiting on it whatever it read, so a call of another value that joined a render that read a keyed vary past its walk is served that value's copy"
			},
			{
				name: 'cut_opener_flight_unsettled',
				breaks: DEADLOCK,
				what: "a ticket cut before its settle ends without answering its flight (the answer given outside the ticket's one end), so its joiners wait for ever (#159)"
			}
		],
		today: [],
		rig: {
			sizes: { MaxReqs: '2', Cap: '2', Ttl: '2', MaxTime: '2', Shares: 'FALSE' },
			sizes_in_words: '{MaxReqs} requests, a cap of {Cap} renders, a ttl of {Ttl} ticks',
			rests: vary_tree_rests,
			test: 'packages/core/test/formal-vary-tree.test.ts',
			apart: 'packages/core/test/formal-vary-tree-apart.test.ts',
			bug_sizes: {
				// at a cap of 2, two requests never meet it
				opener_skips_cap: { Cap: '1' }
			},
			unseen: {
				shares_unlike:
					"the rig walks the store's `get` and leaves the design's \"share\" mode out (`Shares: FALSE`): the region render cache's shared renders are driven against the real code by RenderCache's rig (its walks over an opener that leaves, every call leaving, a failure, a render that read the visitor). render-cache-keyed.test.ts's 'a call of another value that joined a keyed render renders its own, never the other value’s' holds it",
				joiners_unbounded:
					"a released joiner meets the cap only as the third render of a key (at a cap of one no request joins), and the design's graph at three requests overflows the checker's stack as it is dumped; vary-store.test.ts's 'visitors arriving one by one after each streamed opener's headers leave never run more than STREAM_RENDERS_PER_KEY renders of the key' holds it",
				remote_id_collides:
					"the rig's backend holds one resource, so no other resource's leaf sits at a key this one reads: the design's colliding leaf is one no step of the rig can put there. vary-store.test.ts's 'two remote payloads that share a backend key never serve each other's answer' holds it"
			}
		}
	},
	{
		name: 'StreamedStore',
		code: [
			'packages/postrender/src/server.ts',
			'packages/core/src/server/vary-store.ts',
			'packages/core/src/server/vary-commit.ts'
		],
		states: 9125,
		constants: { MaxReqs: '3', Cap: '2' },
		invariants: [
			'SettledWhole',
			'FirstNeverGranted',
			'HasAllReads',
			'NoJoinerWaits',
			'RendersBounded',
			'CutNeverKept',
			'ExpiredReplaced',
			'NoGraftAfterClear',
			'CommitFenced'
		],
		properties: [],
		liveness: [],
		bugs: [
			{
				name: 'store_on_headers',
				breaks: 'SettledWhole',
				what: "the page store settles a streamed page's ticket when its headers leave, so the copy kept is of a stream that had not closed whole"
			},
			{
				name: 'first_answer_granted',
				breaks: 'FirstNeverGranted',
				what: "a streamed page's first answer is granted like a whole one, though its headers left before its reads ended"
			},
			{
				name: 'streamed_leaf_head_reads',
				breaks: 'HasAllReads',
				what: 'the leaf is keyed on the reads made before the headers left, so a vary read after the head is missing from its keys'
			},
			{
				name: 'streamed_joiner_waits',
				breaks: 'NoJoinerWaits',
				what: "the flight stays out until the opener's stream ends, so its joiners wait out the whole stream (#139)"
			},
			{
				name: 'joiners_unbounded',
				breaks: 'RendersBounded',
				what: 'a joiner released at the headers takes a ticket without passing the cap, so more renders of the page run than STREAM_RENDERS_PER_KEY'
			},
			{
				name: 'left_kept',
				breaks: 'CutNeverKept',
				what: 'a stream whose visitor left is settled as if whole, so a cut page is stored (#144)'
			},
			{
				name: 'expired_leaf_kept',
				breaks: 'ExpiredReplaced',
				what: 'a leaf is written only where none is (`ifAbsent`), so an expired leaf the backend still keeps blocks the next whole stream (#101)'
			},
			{
				name: 'put_after_evict_during_stream',
				breaks: 'NoGraftAfterClear',
				what: 'a ticket is fenced by its flight alone, so an opener whose flight landed at its headers stores the page from before an evict that came during its tail (#143)'
			},
			{
				name: 'fence_checked_before_puts_only',
				breaks: 'NoGraftAfterClear',
				what: 'the commit checks its fence before its put and not after it, so an evict that ran while it was out leaves the old page stored (#143)'
			},
			{
				name: 'reevict_unfanned',
				breaks: 'NoGraftAfterClear',
				what: "the commit's evict again goes to the backend alone, so an edge that filled from the stale leaf keeps it (#146)"
			},
			{
				name: 'mark_compared_by_clock',
				breaks: 'NoGraftAfterClear',
				what: "the evict mark is compared with the ticket's start by time, so an evict from a process whose clock runs behind does not fence a stream in one whose clock runs ahead (#118)"
			},
			{
				name: 'mark_after_backend_evict',
				breaks: 'NoGraftAfterClear',
				what: 'the backend evicts before the mark and the fence move, so a ticket that read the old mark stores the page from before the evict'
			},
			{
				name: 'commit_unguarded',
				breaks: 'CommitFenced',
				what: 'the commit body holds the backend, not `CommitIO`, so after its task timed out it still puts (#151)'
			},
			{
				name: 'cut_opener_flight_unsettled',
				breaks: DEADLOCK,
				what: 'an opener whose visitor left before its headers ends its ticket without answering its flight, so its joiners wait for ever (#159)'
			}
		],
		unread: {
			'VaryTreePromise!NeverWrongLeaf': VARY_TREE_ITS_OWN,
			'VaryTreePromise!LeafOwnsResource': VARY_TREE_ITS_OWN,
			'VaryTreePromise!JoinsItsWalk': VARY_TREE_ITS_OWN,
			'VaryTreePromise!OnceUnderLag': VARY_TREE_ITS_OWN,
			'VaryTreePromise!Once': VARY_TREE_ITS_OWN,
			'VaryTreePromise!WritesBounded': VARY_TREE_ITS_OWN,
			'VaryTreePromise!NoCascade': VARY_TREE_ITS_OWN,
			'VaryTreePromise!SettledAfterPuts': VARY_TREE_ITS_OWN,
			'VaryTreePromise!StreamedLeafHasAllReads': VARY_TREE_ITS_OWN,
			'VaryTreePromise!UnprovedSaid': VARY_TREE_ITS_OWN,
			'VaryTreePromise!WithinTtl': VARY_TREE_ITS_OWN,
			'VaryTreePromise!LetGoFresh': VARY_TREE_ITS_OWN,
			'VaryTreePromise!Stored': VARY_TREE_ITS_OWN,
			'VaryTreePromise!Rendered': VARY_TREE_ITS_OWN,
			'VaryTreePromise!Hits': VARY_TREE_ITS_OWN
		},
		today: [],
		unrigged:
			'the code this design stands for (the page store over vary-store.ts and vary-commit.ts) lands in this pull request after it; its rig lands with the page store'
	},
	{
		name: 'StoredPage',
		code: [
			'packages/core/src/server/vary-store.ts',
			'packages/core/src/server/vary-commit.ts',
			'packages/postrender/src/postrender.ts'
		],
		states: 7620,
		constants: { MaxReqs: '2', MaxClears: '1' },
		invariants: ['NotBefore', 'NotKept', 'LetGo', 'Once', 'Stored', 'JoinOwnVariant'],
		properties: [],
		liveness: ['Answered'],
		bugs: [
			{
				name: 'retract_checked_late',
				breaks: 'NotBefore',
				what: "a hit is held against a retracting ticket only when the walk answers, so a GET that came after a clear answered, and read the stale write before the commit's re-evict landed, is served the page from before the clear (#2920)"
			},
			{
				name: 'no_retract_check',
				breaks: 'NotBefore',
				what: 'a hit is never held against a retracting ticket, so a GET is served the stale write while the commit evicts it again (#332)'
			},
			{
				name: 'no_retract',
				breaks: 'NotKept',
				what: 'a commit whose fence moved while its puts were out keeps its page stored, instead of evicting it again'
			},
			{
				name: 'fence_checked_before_puts_only',
				breaks: 'NotKept',
				what: 'the commit checks its fence before its puts and not after them, so a clear whose evict landed while they were out leaves the page from before it stored (was put_during_evict, #2921)'
			},
			{
				name: 'put_during_evict',
				breaks: 'Stored',
				what: "a ticket made while an evict of its page is out (a clear's, or a commit's evict again, or one a retracting ticket will send) counts as fresh, so it puts, and that evict lands after it and takes the new page out (#2921)"
			},
			{
				name: 'clear_keeps_flight',
				breaks: 'LetGo',
				what: "a clear leaves the page's flights in place, so the requests that joined a render the clear's fence stopped keep waiting on it"
			},
			{
				name: 'joiners_hang',
				breaks: 'LetGo',
				what: 'a clear drops the flights but never lets their joiners go, so they wait on a render the clear stopped, instead of walking again'
			},
			{
				name: 'no_join',
				breaks: 'Once',
				what: 'a miss renders the page itself instead of joining the flight of its walk, so two renders of one version and value run at once'
			},
			{
				name: 'join_serves_opener',
				breaks: 'JoinOwnVariant',
				what: "a joiner is served the opener's stored copy whatever its value, so a visitor of another value is served the opener's variant (server.ts:651-662)"
			},
			{
				name: 'join_unwoken',
				breaks: 'Answered',
				what: 'a ticket that stored its page never answers the requests that joined its flight'
			}
		],
		unread: {
			'VaryTreePromise!LeafOwnsResource': VARY_TREE_ITS_OWN,
			'VaryTreePromise!JoinsItsWalk': VARY_TREE_ITS_OWN,
			'VaryTreePromise!OnceUnderLag': VARY_TREE_ITS_OWN,
			'VaryTreePromise!Once': VARY_TREE_ITS_OWN,
			'VaryTreePromise!ExpiredReplaced': VARY_TREE_ITS_OWN,
			'VaryTreePromise!WritesBounded': VARY_TREE_ITS_OWN,
			'VaryTreePromise!NoCascade': VARY_TREE_ITS_OWN,
			'VaryTreePromise!NoGraftAfterClear': VARY_TREE_ITS_OWN,
			'VaryTreePromise!SettledAfterPuts': VARY_TREE_ITS_OWN,
			'VaryTreePromise!StreamedLeafHasAllReads': VARY_TREE_ITS_OWN,
			'VaryTreePromise!NoJoinerWaits': VARY_TREE_ITS_OWN,
			'VaryTreePromise!RendersBounded': VARY_TREE_ITS_OWN,
			'VaryTreePromise!CutNeverKept': VARY_TREE_ITS_OWN,
			'VaryTreePromise!CommitFenced': VARY_TREE_ITS_OWN,
			'VaryTreePromise!UnprovedSaid': VARY_TREE_ITS_OWN,
			'VaryTreePromise!WithinTtl': VARY_TREE_ITS_OWN,
			'VaryTreePromise!LetGoFresh': VARY_TREE_ITS_OWN,
			'VaryTreePromise!Stored': VARY_TREE_ITS_OWN,
			'VaryTreePromise!Rendered': VARY_TREE_ITS_OWN,
			'VaryTreePromise!Hits': VARY_TREE_ITS_OWN
		},
		today: [],
		rig: {
			sizes: { MaxReqs: '2', MaxClears: '1' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '{MaxReqs} GETs of 2 values, {MaxClears} clear',
			// nothing is out and no request is half done
			rests: (s) =>
				s.cph === 'idle' && (s.ph as string[]).every((ph) => ph === 'idle' || ph === 'done'),
			test: 'packages/postrender/test/formal-stored-page.test.ts',
			apart: 'packages/postrender/test/formal-stored-page-apart.test.ts',
			unseen: {
				joiners_hang:
					"from where it forks no walk reaches a rest: the joiners wait on a flight the clear dropped, and at one clear nothing else lets them go. Code that leaves them waiting differs on the rig's own walks, at every clear with a joiner waiting, where the design sends their walks again (as VaryTree's rig does at each evict that drops a flight with a joiner on it)"
			}
		}
	},
	{
		name: 'TagIndex',
		code: [
			'packages/core/src/server/vary-store.ts',
			'packages/core/src/server/vary-commit.ts',
			'packages/postrender/src/backends/redis.ts',
			'packages/postrender/src/backends/cloudflare-kv.ts'
		],
		states: 14841,
		constants: { Tags: '{"t1", "t2"}', MaxGets: '2', MaxPubs: '2' },
		invariants: ['NotBefore', 'NotKept', 'Filed'],
		properties: ['OnlyItsPages'],
		liveness: ['Answered', 'Settles'],
		bugs: [
			{
				name: 'failed_put_kept',
				breaks: 'NotKept',
				what: 'a put that fails is not counted as one that may have written, so a render a clear ended while its put was out, whose put failed after it landed (the connection dropped after the write), keeps its page stored: nothing evicts it again, and a GET after the clear answered is served the page from before it (#3083)'
			},
			{
				name: 'take_ignores_copy',
				breaks: 'OnlyItsPages',
				what: "a clear's take deletes every page filed under its source, whatever the copy stored now read: a put leaves the page in the sets of the sources an earlier render read, so a clear of a source the stored page no longer reads clears it (#3086)"
			},
			{
				name: 'page_before_tags',
				breaks: 'Filed',
				what: 'a put writes the page before its index keys, so a put that fails between the two leaves a page no clear of its source, and no evict again by its resource, reaches (#3084)'
			},
			{
				name: 'unfiled',
				breaks: 'Filed',
				what: 'a put stores the page without filing it under the source its render read, so a clear of that source misses it'
			},
			{
				name: 'no_stale',
				breaks: 'NotBefore',
				what: 'a clear by source leaves the fence of the ticket out where it was, so the ticket stores the page from before the clear once the clear answered, and the next GET is served that'
			},
			{
				name: 'stale_kept',
				breaks: 'NotKept',
				what: 'a render a clear ended while its put was out keeps its page stored once the put answers, instead of evicting it again'
			},
			{
				name: 'no_retract_check',
				breaks: 'NotBefore',
				what: 'a read of the page is not refused while a ticket evicts a stale write of it again, so a GET after the clear answered is served the stale write before the evict again lands'
			},
			{
				name: 'take_keeps_pages',
				breaks: 'NotBefore',
				what: "a clear's take deletes the source's set and leaves the pages filed under it stored, so a GET after the clear answered is served the page from before it"
			},
			{
				name: 'publish_unanswered',
				breaks: 'Settles',
				what: 'a clear by source never answers once its take answered'
			},
			{
				name: 'back_unanswered',
				breaks: 'Answered',
				what: "a ticket's evict again never answers, so the ticket never ends and the page's reads stay refused"
			}
		],
		today: [],
		rig: {
			sizes: { Tags: '{"t1", "t2"}', MaxGets: '2', MaxPubs: '2' },
			sizes_in_words: '{Tags} sources, {MaxGets} GETs in turn, {MaxPubs} clears by source',
			rests: tag_index_rests,
			test: 'packages/postrender/test/formal-tag-index.test.ts',
			apart: 'packages/postrender/test/formal-tag-index-apart.test.ts',
			unseen: {
				publish_unanswered:
					"it only takes the clear's answer away; the rig's own walks compare every clear's answer at every step",
				back_unanswered:
					"it only takes the evict again's answer away; the rig's own walks compare the evicts running and the reads refused at every step"
			}
		}
	},
	{
		name: 'CookieCarry',
		code: ['packages/core/src/server/cookie-carry.ts', 'packages/core/src/hooks.ts'],
		states: 142909,
		constants: { Names: '{"a", "b"}', MaxWrites: '3', MaxStates: '1' },
		invariants: [
			'EachOnce',
			'LastWins',
			'OwnOnly',
			'HtmlTwin',
			'FirstCarries',
			'RefusedAfter',
			'PersistOnce',
			'StateAfterAnswerSaid'
		],
		properties: [],
		liveness: [],
		owes_nothing:
			"a recorder of one request's cookie writes and the answers that carry them, with an owner's state persisted at the first answer: every step is the app's (a write, a sub-request, an owner's state changing, an answer leaving), each taken in its own step, and nothing it starts waits on the carry",
		bugs: [
			{
				name: 'persist_twice',
				breaks: 'PersistOnce',
				what: "an answer asks an owner to persist twice (once in the plugin's stage, once in `owned()`), so its state line is sent twice and `og-a` is signed twice"
			},
			{
				name: 'hit_skips_persist',
				breaks: 'PersistOnce',
				what: "a page store hit answers without asking the owners to persist, so a first visit served from the store never records the visitor's sticky arm"
			},
			{
				name: 'state_dropped_silently',
				breaks: 'StateAfterAnswerSaid',
				what: 'an owner whose state changed after the answer persisted it drops the change without a word, so a sticky change a late region made is lost unseen'
			},
			{
				name: 'every_write',
				breaks: 'EachOnce',
				what: 'an answer carries a line for every write, so a cookie written twice is sent twice'
			},
			{
				name: 'by_name_alone',
				breaks: 'EachOnce',
				what: 'writes are keyed by their name alone, so a cookie of one name at two paths is sent at one'
			},
			{
				name: 'no_domain',
				breaks: 'EachOnce',
				what: 'writes are keyed by their name and path alone, so a cookie of one name and path set for two domains is sent for one'
			},
			{
				name: 'raw_path',
				breaks: 'EachOnce',
				what: "writes are keyed by the path as written, so `''` and `/p.html` on `/p.html` send the one cookie twice"
			},
			{
				name: 'subrequest_ignored',
				breaks: 'EachOnce',
				what: 'a cookie from a sub-request the app answered in process is never recorded, so the answer drops it'
			},
			{
				name: 'first_wins',
				breaks: 'LastWins',
				what: "a cookie written twice carries its first write's value"
			},
			{
				name: 'any_subrequest',
				breaks: 'OwnOnly',
				what: 'a cookie from a sub-request a proxy or a third party answered is recorded, so the answer sends a cookie Kit would not'
			},
			{
				name: 'no_twin',
				breaks: 'HtmlTwin',
				what: "a cookie whose path ends in `.html` is not sent for its data file, so the page's data requests never carry it"
			},
			{
				name: 'every_answer',
				breaks: 'FirstCarries',
				what: 'every answer that leaves through the carry carries the cookies again'
			},
			{
				name: 'set_after_dropped',
				breaks: 'RefusedAfter',
				what: 'a `cookies.set` after the answer left is dropped without a word'
			},
			{
				name: 'late_subrequest_dropped',
				breaks: 'RefusedAfter',
				what: 'a cookie from a sub-request the app answered after the answer left is dropped without a word: the fetch answers as if it reached the browser'
			}
		],
		today: [],
		rig: {
			sizes: { Names: '{"a", "b"}', MaxWrites: '2', MaxStates: '1' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '{Names} names, 2 domains, {MaxWrites} writes, 2 answers, {MaxStates} state',
			rests: (s) => (s.answers as number) > 0,
			test: 'packages/core/test/formal-cookie-carry.test.ts',
			apart: 'packages/core/test/formal-cookie-carry-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'Vary',
		code: ['packages/core/src/plugin/reads.ts', 'packages/core/src/plugin/hooks.ts'],
		states: 2892,
		constants: { MaxReqs: '2' },
		invariants: [
			'NotedWithValue',
			'OwnerUnique',
			'UnlistedStaysPerVisitor',
			'CarrierOnlyWhenRecomputable',
			'CarrierExact',
			'InputsRoundTrip',
			'ResourceIncludesListedQuery',
			'SameReadsNoRequest'
		],
		properties: [],
		liveness: [],
		owes_nothing:
			"what a render's reads note and who owns them: every step is the app's (the handle made, a request, a read, the page store's warm request), and a note is made in the read's own step, so nothing waits on the read set",
		bugs: [
			{
				name: 'keyed_without_recompute',
				breaks: 'NotedWithValue',
				what: 'a vary noted with a value is keyed although its owner cannot recompute it, so a cache shares a render among visitors whose values it never checked'
			},
			{
				name: 'two_owners_one_vary',
				breaks: 'OwnerUnique',
				what: 'two owners that claim one prefix are both registered, so which one recomputes a vary depends on their order'
			},
			{
				name: 'unlisted_cookie_keyed',
				breaks: 'UnlistedStaysPerVisitor',
				what: 'a cookie or header no owner lists is noted with its value and keyed, so a render that read a session cookie is shared by its value'
			},
			{
				name: 'carrier_without_recompute',
				breaks: 'CarrierOnlyWhenRecomputable',
				what: 'a vary its owner cannot recompute is given an edge source, so an edge keys on a value origin can never check'
			},
			{
				name: 'whole_cookie_key',
				breaks: 'CarrierExact',
				what: 'the flag is carried by the whole `og-a` cookie, so an edge splits visitors who share the arm by every unrelated entry they hold'
			},
			{
				name: 'inputs_drift',
				breaks: 'InputsRoundTrip',
				what: "an owner's inputs write the entry at another revision than recompute reads, so a warm request renders the default arm under the arm it was asked for"
			},
			{
				name: 'query_as_vary_private',
				breaks: 'ResourceIncludesListedQuery',
				what: 'a read of a listed query parameter notes a vary, so every page with one in its URL needs an edge proof and is private without one'
			},
			{
				name: 'same_flag_reads_request',
				breaks: 'SameReadsNoRequest',
				what: "a flag whose deciders all say `request: false` is carried `same` though one of them read a cookie, so every cache shares one visitor's answer"
			}
		],
		today: [],
		rig: {
			sizes: { MaxReqs: '2' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '{MaxReqs} requests, 5 kinds of read, 1 or 2 owners',
			rests: () => true,
			test: 'packages/core/test/formal-vary.test.ts',
			apart: 'packages/core/test/formal-vary-apart.test.ts',
			unseen: {
				whole_cookie_key:
					"the flags owner's carrier is @ogygia/flags' code: core's rig drives a stand-in owner through the real registry, so a whole-cookie carrier would be the stand-in's (the flags rigs walk the real one)",
				inputs_drift:
					"the flags owner's `inputs` and `recompute` are @ogygia/flags' code: core's rig drives a stand-in owner through the real registry, so a drift would be the stand-in's (the flags rigs walk the real one)",
				same_flag_reads_request:
					"what a `request: false` decider may read is @ogygia/flags' code: core's rig drives a stand-in owner whose shared flag reads nothing (flags' pipeline tests hold the real guard: `a request: false adapter that reads a cookie gives no answer on the dev server`)"
			}
		}
	},
	{
		name: 'Verdict',
		code: ['packages/core/src/server/verdict.ts', 'packages/core/src/hooks.ts'],
		states: 19872,
		constants: {},
		invariants: [
			'OneWriter',
			'NoWiden',
			'HandshakeCovers',
			'CarrierMatchesRequest',
			'PublicKeyedNotBrowserFresh',
			'NoServePastChange',
			'VaryNamesWhatWasRead',
			'QueryResourceProved',
			'PublicKeyedVariesOnProof',
			'PersonalPrivate',
			'KeyedPrivateByDefault',
			'AppMaxAgeKept',
			'PublicNoVaryCookie',
			'ImmutableRebuilt',
			'UnchangedWithoutOptIn',
			'PerVisitorNeverPublic',
			'SameVaryShared'
		],
		properties: [],
		liveness: [],
		owes_nothing:
			"one answer's cache headers: what it read and was told is set as it is made, and it leaves through `owned()` in the app's one step; the verdict is a function of those, so nothing waits on it",
		bugs: [
			{
				name: 'per_visitor_seen_loosened',
				breaks: 'PerVisitorNeverPublic',
				what: 'a per-visitor answer a page store saw, with no `cache-control` of the app, leaves `private, max-age=0` where it was `private, no-store`, so a browser may keep it on disk'
			},
			{
				name: 'two_writers',
				breaks: 'OneWriter',
				what: "the page store's response stage writes its grant into `cache-control` itself, so the header that survives depends on which stage ran last"
			},
			{
				name: 'edge_after_verdict',
				breaks: 'NoWiden',
				what: "the grant's edge headers are applied after the verdict, so a keyed answer the verdict made private leaves public"
			},
			{
				name: 'payload_carried',
				breaks: 'HandshakeCovers',
				what: 'a keyed vary carried by a cookie counts as proved without any `og-key`, so a cache that never keyed on the cookie stores the answer for everybody'
			},
			{
				name: 'asserted_keys',
				breaks: 'HandshakeCovers',
				what: "the app's word about what its CDN keys on counts as proof, so a keyed answer is public behind a CDN that keys on the URL alone"
			},
			{
				name: 'grant_without_key_proof',
				breaks: 'HandshakeCovers',
				what: 'a request with no `og-key` for the keyed vary is granted publicly, so the edge stores it under a key that does not hold the vary'
			},
			{
				name: 'proof_ignores_source',
				breaks: 'HandshakeCovers',
				what: 'an `og-key` with the right value under another source hash counts as proof, so an edge that keyed by an older program shares the answer by the old split'
			},
			{
				name: 'grant_without_edge_proof',
				breaks: 'HandshakeCovers',
				what: 'an `og-key` on a connection whose edge proof did not hold counts, so a client that reaches origin directly chooses the key its answer is stored under'
			},
			{
				name: 'poisoned_by_mismatch',
				breaks: 'CarrierMatchesRequest',
				what: 'an `og-key` whose value differs from what origin decided (a forged or stale entry) still makes the answer public, so the edge stores one arm under the other arm’s key'
			},
			{
				name: 'app_max_age_on_public_keyed',
				breaks: 'PublicKeyedNotBrowserFresh',
				what: "a proved public answer keeps the app's `max-age`, so a browser keeps one visitor's keyed copy fresh after its values change"
			},
			{
				name: 'ttl_ignores_schedule',
				breaks: 'NoServePastChange',
				what: "the grant's lifetimes are not capped at the keyed varies' `changesAt`, so an ended experiment's arm is served from a cache past its end"
			},
			{
				name: 'vary_cookie_for_query',
				breaks: 'VaryNamesWhatWasRead',
				what: 'a private answer keyed only by its listed query names `Cookie` in `Vary`, so every cookie change evicts a copy the URL already keys'
			},
			{
				name: 'header_vary_unnamed',
				breaks: 'VaryNamesWhatWasRead',
				what: 'a private answer keyed by a header does not name it in `Vary`, so a cache behind the edge serves it for another value of the header'
			},
			{
				name: 'outside_input_browser_cached',
				breaks: 'VaryNamesWhatWasRead',
				what: "a private answer keyed by a header or an origin-only rule keeps the app's `max-age`, so the browser keeps it fresh though no `Vary` can key what it read"
			},
			{
				name: 'query_grant_unproved',
				breaks: 'QueryResourceProved',
				what: 'a URL with a listed query is granted publicly while `og-key` names another resource, so a cache that keys no query string serves `/list?page=2` for `/list`'
			},
			{
				name: 'proof_header_unvaried',
				breaks: 'PublicKeyedVariesOnProof',
				what: 'a proved public answer carries no `Vary: og-key`, so a URL-keyed cache between the edge and origin stores it for every key'
			},
			{
				name: 'lifetime_untargeted',
				breaks: 'PublicKeyedVariesOnProof',
				what: 'a proved answer behind an edge with a header of its own puts its shared lifetime in `cache-control`, so a URL-keyed tier that reads it keeps the answer too'
			},
			{
				name: 'personal_kept_public',
				breaks: 'PersonalPrivate',
				what: "an answer that persists state keeps the page store's grant, so a cache stores one visitor's `Set-Cookie` for everybody"
			},
			{
				name: 'app_cc_wins',
				breaks: 'KeyedPrivateByDefault',
				what: "the app's `public` wins over the verdict on a keyed answer no edge proved, so a cache shares one visitor's render by URL"
			},
			{
				name: 'not_modified_skipped',
				breaks: 'KeyedPrivateByDefault',
				what: "a 304 leaves without the verdict, so the app's own `cache-control` makes a keyed copy public on revalidation"
			},
			{
				name: 'app_max_age_dropped',
				breaks: 'AppMaxAgeKept',
				what: "a private answer keyed only by cookies or the listed query loses the app's `max-age`, so the browser asks again for a page its key covers"
			},
			{
				name: 'vary_cookie_public',
				breaks: 'PublicNoVaryCookie',
				what: 'a proved public answer keyed by a cookie keeps `Vary: Cookie`, so the edge splits it by every cookie a visitor holds'
			},
			{
				name: 'immutable_skipped',
				breaks: 'ImmutableRebuilt',
				what: "a fetched `Response`'s immutable headers are not rebuilt, so the verdict cannot be written and the app's public headers leave on a keyed answer"
			},
			{
				name: 'unread_marked',
				breaks: 'UnchangedWithoutOptIn',
				what: 'an answer that read nothing, with no page store, is made `private, no-store`, so an app that opted into nothing gets other headers'
			},
			{
				name: 'per_visitor_public',
				breaks: 'PerVisitorNeverPublic',
				what: "an answer that read a per-visitor vary keeps the app's `public, s-maxage`, so a CDN serves one visitor's page to everyone"
			},
			{
				name: 'same_vary_keyed',
				breaks: 'SameVaryShared',
				what: 'a vary the same for every request counts as keyed, so a page that read only a shared flag is private unless an edge proves a key nobody needs'
			},
			{
				name: 'same_ttl_uncapped',
				breaks: 'NoServePastChange',
				what: 'a grant of a page that read a shared flag is not capped at its `changesAt`, so a scheduled switch keeps serving the old answer from a cache'
			}
		],
		today: [],
		rig: {
			sizes: {},
			sizes_in_words: 'every answer the design sets up, one step each',
			rests: (s) => s.done === true,
			test: 'packages/core/test/formal-verdict.test.ts',
			apart: 'packages/core/test/formal-verdict-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'View',
		code: ['packages/core/src/server/view.ts', 'packages/postrender/src/views.ts'],
		states: 22166,
		constants: { MaxReqs: '2' },
		invariants: ['EdgeHitExposed', 'BotNotExposed', 'EdgeAndOriginOnce', 'IngestOnlyFromLogs'],
		properties: [],
		liveness: [],
		owes_nothing:
			"views and their exposures: every step is a visitor's request, the CDN dropping a record, or the CDN delivering an invocation's records, and origin's view and the ingest's run in the step that hands them their request or records, so nothing waits on either",
		bugs: [
			{
				name: 'edge_hit_unexposed',
				breaks: 'EdgeHitExposed',
				what: 'the ingest skips a `hit` as it skips `origin`, so an experiment on an edge-cached page sees only its misses'
			},
			{
				name: 'edge_view_trusted',
				breaks: 'EdgeHitExposed',
				what: "the ingest exposes the value the record's `og-key` names without recomputing it, so a forged or stale record exposes an arm the visitor's identity does not have"
			},
			{
				name: 'ingest_trusts_empty_key',
				breaks: 'EdgeHitExposed',
				what: 'a record with no `og-key` is read as a page that read no vary, so a hit whose key was dropped to fit is a silent zero instead of a walk'
			},
			{
				name: 'lost_record_silent',
				breaks: 'EdgeHitExposed',
				what: 'a delivery that lost a page or hole record is not said, so an undercount past the CDN’s log budget goes unseen'
			},
			{
				name: 'fallback_hole_ingested',
				breaks: 'EdgeHitExposed',
				what: 'a hole record whose include fell back (`e=throw`) is ingested, so a hole the visitor never saw is exposed'
			},
			{
				name: 'bot_exposed',
				breaks: 'BotNotExposed',
				what: "the ingest does not ask the app's visitor whether a record is a crawler's, so bots' edge hits become exposures"
			},
			{
				name: 'miss_ingested',
				breaks: 'EdgeAndOriginOnce',
				what: 'a `cache=origin` record is ingested, so a miss origin already counted is exposed twice where the target sends no `og-rid`'
			},
			{
				name: 'request_id_unproved',
				breaks: 'EdgeAndOriginOnce',
				what: "origin takes `og-rid` as the exposure id on a connection with no edge proof, so a client chooses an id another request's view has, and a sink drops one as a copy"
			},
			{
				name: 'subrequest_ingested',
				breaks: 'EdgeAndOriginOnce',
				what: "the receiver hands on the line of the edge's own Cache API lookup, so one visitor request is exposed under two ids"
			},
			{
				name: 'ingest_reachable_by_request',
				breaks: 'IngestOnlyFromLogs',
				what: 'a request to origin can deliver records to the ingest, so anyone can post edge hits and choose how many exposures an arm gets'
			}
		],
		today: [],
		rig: {
			sizes: { MaxReqs: '1' },
			sizes_in_words: '{MaxReqs} request, its records delivered, lost or not',
			rests: (s) => (s.log as unknown[]).length === 0,
			test: 'packages/core/test/formal-view.test.ts',
			apart: 'packages/core/test/formal-view-apart.test.ts',
			// (a client's `og-rid` names another request's id only when there is another request)
			bug_sizes: { request_id_unproved: { MaxReqs: '2' } },
			unseen: {}
		}
	},
	{
		name: 'FirstVisitRace',
		code: [
			'packages/core/src/server/request-model.ts',
			'packages/flags/src/session.ts',
			'packages/flags/src/instance.ts'
		],
		// 55817 (was 31940) since each request's page reads one of two sticky flags, its answer writes
		// the whole `og-a`, and the browser may start as a returning visitor, with or without an old
		// entry: of two parallel answers, the later `og-a` drops the earlier one's entry.
		states: 55817,
		constants: { MaxReqs: '3', MaxReads: '2' },
		invariants: ['ResponseConsistent', 'ConvergesAfterOne', 'KeepsArm'],
		properties: [],
		liveness: [],
		owes_nothing:
			"a browser's racing first requests: every step is the browser's (a send, a receive), a render's read, or an answer leaving, each a step of the app's, and a chain's mint, decision and persist happen in the step that asks them, so nothing waits on them",
		bugs: [
			{
				name: 'mint_per_read',
				breaks: 'ResponseConsistent',
				what: '`browserId` mints a new `og-vid` on each read of a chain with none, so a page renders the arm of the first id and persists the last'
			},
			{
				name: 'persist_from_other_chain',
				breaks: 'ResponseConsistent',
				what: "an answer persists the memo of whichever chain read last (one session for a browser with no id yet), so its cookies name another response's arms"
			},
			{
				name: 'entry_ignored',
				breaks: 'ConvergesAfterOne',
				what: 'a later request asks the vendor again instead of reading its `og-a` entry, so a visitor who already has an arm can get the other one'
			},
			{
				name: 'vendor_not_per_visitor',
				breaks: 'KeepsArm',
				what: "the app's adapter answers one visitor differently on each ask: two answers sent in parallel each write the whole `og-a`, the browser keeps the later one, and the entry only the earlier one held is decided again, into the other arm"
			}
		],
		today: [],
		rig: {
			sizes: { MaxReqs: '2', MaxReads: '2' },
			sizes_in_words: '{MaxReqs} requests of {MaxReads} reads each',
			rests: () => true,
			test: 'packages/flags/test/formal-first-visit-race.test.ts',
			apart: 'packages/flags/test/formal-first-visit-race-apart.test.ts',
			unseen: {
				vendor_not_per_visitor:
					"the vendor is the app's: the rig's answers each ask with the design's arm, so it takes the planted design's answers as readily as the clean one's, and at the rig's two requests no entry is lost. packages/flags/test/parallel-answers.test.ts walks the trace the planted bug gives in the code"
			}
		}
	},
	{
		name: 'BatchAsk',
		code: ['packages/flags/src/session.ts'],
		states: 1160,
		constants: { MaxReads: '3' },
		invariants: [
			'OneCallPerTick',
			'NoLostQuery',
			'BudgetStops',
			'StaleOnEnd',
			'HandlesFirst',
			'LocalNoTick'
		],
		properties: [],
		liveness: ['ReadSettles'],
		bugs: [
			{
				name: 'ask_per_read',
				breaks: 'OneCallPerTick',
				what: 'each read in a tick makes its own call to the adapter, so a page that reads ten flags calls its vendor ten times'
			},
			{
				name: 'lost_between_ticks',
				breaks: 'NoLostQuery',
				what: 'a read that arrives while a call is out joins the call already out, so its flag is answered by a call that never asked for it'
			},
			{
				name: 'asks_past_budget',
				breaks: 'BudgetStops',
				what: 'a batch collected before the budget was spent is still asked once it is, so a slow vendor gates the chain past its budget'
			},
			{
				name: 'decide_after_end',
				breaks: 'StaleOnEnd',
				what: 'a call still out when the chain ends decides its flags as it lands, so the memo of a chain that ended changes'
			},
			{
				name: 'context_before_handles',
				breaks: 'HandlesFirst',
				what: "a read resolves the adapter's context before asking whether the adapter handles its flag, so a flag no vendor decides waits on a CDP call"
			},
			{
				name: 'local_waits_tick',
				breaks: 'LocalNoTick',
				what: "a local adapter's query waits for the batch's tick, so an override or a stored entry waits on a remote call"
			},
			{
				name: 'tick_lost',
				breaks: 'ReadSettles',
				what: 'the scheduled move to `asking` never runs, so a read waiting in the batch waits until its request ends'
			}
		],
		today: [],
		rig: {
			sizes: { MaxReads: '2' },
			sizes_in_words: '{MaxReads} reads, of a remote, a local and no adapter',
			rests: (s) => s.out === 0 && (s.bt === 'idle' || s.bt === 'ended') && s.budget !== 'running',
			test: 'packages/flags/test/formal-batch-ask.test.ts',
			apart: 'packages/flags/test/formal-batch-ask-apart.test.ts',
			unseen: {
				tick_lost:
					"it only takes steps away (the scheduled move to `asking` never runs): no walk of its graph has a step the design without it lacks, so none can tell it. The main walks take every tick at the design's step, and code whose tick never runs leaves its read waiting there"
			}
		}
	},
	{
		name: 'ExperimentFloor',
		code: [
			'packages/flags/src/pure-core.ts',
			'packages/flags/src/model.ts',
			'packages/flags/src/testing.ts',
			'packages/core/src/server/request-model.ts',
			'packages/postrender/src/edge/walk.ts'
		],
		// 2036 (was 1460) since a visit may carry an `og-vid` the browser kept: the states it added
		// are the visits whose sent id is used, or deleted, under the mint rule's consent.
		states: 2036,
		constants: { Sites: '{"edge", "origin"}' },
		invariants: [
			'LayerExclusive',
			'PureIsFloor',
			'ScheduleBounded',
			'PureExcludesUser',
			'UserAcrossBrowsers',
			'KeyIsEdgeKey',
			'MintOnlyWithConsent',
			'LogOnlyWithConsent',
			'UseOnlyWithConsent',
			'WithdrawnIdDeleted',
			'HoldoutChangeWarned',
			'TrafficIndependent'
		],
		properties: ['RampMonotone'],
		liveness: [],
		owes_nothing:
			"an experiment's decisions over every key: every step is the app's (a declaration changed, the clock, a first visit), and each decides every key in the step that changes what it decides from, so nothing waits on a decision",
		bugs: [
			{
				name: 'lanes_overlap_ignored',
				breaks: 'LayerExclusive',
				what: "a member declared into another member's lanes is taken, so a visitor in the shared lane is in two experiments of one layer"
			},
			{
				name: 'bucket_from_bottom',
				breaks: 'RampMonotone',
				what: 'the treatments take their buckets from control up, so raising the last-declared treatment moves visitors from one treatment to another (#106)'
			},
			{
				name: 'traffic_lowered_unwarned',
				breaks: 'RampMonotone',
				what: 'lowering the traffic of a member kept by hash is not said, so assigned visitors leave the experiment with no new revision'
			},
			{
				name: 'pure_skips_holdout',
				breaks: 'PureIsFloor',
				what: '`decidePure` skips the holdout step, so an edge puts a held visitor in a treatment origin answers control for'
			},
			{
				name: 'schedule_ignored',
				breaks: 'ScheduleBounded',
				what: 'the floor does not read the schedule, so an ended experiment keeps splitting visitors'
			},
			{
				name: 'user_flag_pure',
				breaks: 'PureExcludesUser',
				what: "an `identity: 'user'` member is given a pure program, so an edge buckets it on `og-vid`, a key origin never hashes for it"
			},
			{
				name: 'user_hashes_vid',
				breaks: 'UserAcrossBrowsers',
				what: "an `identity: 'user'` member hashes the browser id, so one person gets two arms on two browsers"
			},
			{
				name: 'key_from_app_visitor',
				breaks: 'KeyIsEdgeKey',
				what: "origin buckets a browser member on the id the app's `visitor` returns, so a signed-in visitor's arm flips at sign-in and never matches the edge's (#107)"
			},
			{
				name: 'holdout_change_silent',
				breaks: 'HoldoutChangeWarned',
				what: 'raising a holdout while an experiment in its scope runs is not said, so its arms lose visitors unseen (#114)'
			},
			{
				name: 'edge_mints_without_consent',
				breaks: 'MintOnlyWithConsent',
				what: "the edge mints `og-vid` without reading the mint rule's consent cookie, so a visitor who never consented is given an id (#132)"
			},
			{
				name: 'vid_logged_without_consent',
				breaks: 'LogOnlyWithConsent',
				what: "the edge's record names `og-vid` whatever the mint rule says, so a visitor who withdrew consent is still logged by id (F28)"
			},
			{
				name: 'sent_vid_used_without_consent',
				breaks: 'UseOnlyWithConsent',
				what: 'an `og-vid` the browser sends is hashed whatever the mint rule says, so a visitor who withdrew consent is still bucketed by id, at origin and at the edge'
			},
			{
				name: 'withdrawn_vid_kept',
				breaks: 'WithdrawnIdDeleted',
				what: "origin's answer leaves a withdrawn visitor's `og-vid` in the browser, so the id comes back on every request after consent is gone"
			},
			{
				name: 'traffic_shares_split_salt',
				breaks: 'TrafficIndependent',
				what: 'traffic and split hash one salt, so the visitors a traffic share lets in all land in the bottom buckets, control, and the treatments get nobody'
			}
		],
		today: [],
		rig: {
			sizes: { Sites: '{"edge", "origin"}' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '1 experiment beside a lane member, edge and origin',
			rests: () => true,
			test: 'packages/flags/test/formal-experiment-floor.test.ts',
			apart: 'packages/flags/test/formal-experiment-floor-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'StoredAssignment',
		code: [
			'packages/flags/src/stored.ts',
			'packages/flags/src/pure-core.ts',
			'packages/flags/src/instance.ts'
		],
		// 10928 (was 11104) since no write drops an entry for its name being outside the catalog (an
		// assignment's name may have no `:`, and `og-a` holds no kind): the states it lost were
		// cookies with x cleaned up.
		states: 10928,
		constants: {
			Keys: '{0, 1, 2}',
			Changes: '{"rotate", "revise", "week"}',
			Awaits: '{FALSE, TRUE}'
		},
		invariants: [
			'Signed',
			'RevisionOwn',
			'Bounded',
			'ActiveKept',
			'RotationReads',
			'EntryParseIsRecompute',
			'PureSourceIsPure',
			'PureUnrecorded',
			'CleanupIndependentOfLoadOrder',
			'AssignmentKept',
			'CatalogThrowsInLoad'
		],
		properties: [],
		liveness: ['CatalogNeverHangs'],
		bugs: [
			{
				name: 'unsigned_accepted',
				breaks: 'Signed',
				what: 'a cookie no listed secret signed is read, so anyone can pick their own arm by writing `og-a`'
			},
			{
				name: 'revision_ignored',
				breaks: 'RevisionOwn',
				what: 'a stored entry decides at any revision, so a member whose revision moved keeps every visitor in the arm it gave before'
			},
			{
				name: 'stamps_unbounded',
				breaks: 'Bounded',
				what: 'a write keeps every entry, so a visitor who sees many tests grows `og-a` until the front end refuses the request headers'
			},
			{
				name: 'drops_active',
				breaks: 'ActiveKept',
				what: 'the bound drops by name alone, so the entry decided in this request can be the one dropped and the visitor is assigned again next time'
			},
			{
				name: 'rotation_unread',
				breaks: 'RotationReads',
				what: 'only the first secret verifies, so a rotation reassigns every visitor whose cookie the old secret signed'
			},
			{
				name: 'stamp_in_key',
				breaks: 'EntryParseIsRecompute',
				what: "`readEntry` returns the entry's stamp with its variant, so an edge's cache key changes every week the stamp does"
			},
			{
				name: 'entry_parse_drifts',
				breaks: 'EntryParseIsRecompute',
				what: "`readEntry` ignores the entry's revision, so an edge serves a stored arm origin no longer reads"
			},
			{
				name: 'source_form_drifts',
				breaks: 'PureSourceIsPure',
				what: "`decidePureSource` decides a key differently from `decidePure`, so an edge that runs the source text serves another arm than origin's"
			},
			{
				name: 'pure_recorded',
				breaks: 'PureUnrecorded',
				what: 'a pure decision is written to `og-a`, so the cookie grows with entries no one reads and every pure flag costs a persist'
			},
			{
				name: 'cleanup_by_colon',
				breaks: 'AssignmentKept',
				what: "cleanup takes a name with no `:` for a declared member's and drops it when the catalog lacks it, so an assignment named `exp/hero` is never kept and every visitor is assigned again on each answer"
			},
			{
				name: 'cleanup_by_loaded',
				breaks: 'CleanupIndependentOfLoadOrder',
				what: "cleanup judges against the members the process has loaded, so a member whose module did not load drops from every visitor's cookie"
			},
			{
				name: 'members_from_transformed',
				breaks: 'CleanupIndependentOfLoadOrder',
				what: "the members list is the modules transformed so far (dev), so a request before a route's first visit drops that route's entries"
			},
			{
				name: 'cleanup_on_incomplete',
				breaks: 'CleanupIndependentOfLoadOrder',
				what: 'cleanup acts on a load that settled at its bound, so the entries of the module still evaluating are dropped'
			},
			{
				name: 'catalog_waits_on_itself',
				breaks: 'CatalogThrowsInLoad',
				what: '`catalog()` called while the members load runs a declaring module joins that load, which waits on the same module'
			},
			{
				name: 'catalog_waits_route_first',
				breaks: 'CatalogNeverHangs',
				what: 'the members load has no bound, so a declaring module whose route ran first and awaits `catalog()` hangs the load and every request after it'
			}
		],
		today: [],
		rig: {
			sizes: { Keys: '{1}', Changes: '{"rotate", "revise"}', Awaits: '{FALSE, TRUE}' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '2 modules, {Keys} stored entry, a rotation and a revision',
			rests: (s) => s.ld !== 'loading',
			test: 'packages/flags/test/formal-stored-assignment.test.ts',
			apart: 'packages/flags/test/formal-stored-assignment-apart.test.ts',
			unseen: {
				catalog_waits_route_first:
					"it only takes a step away (the load's bound never fires), so no walk of its graph has a step the design without it lacks, and none can tell it. The main walks fire the bound at the design's `Expire`, and code whose load had no bound would leave B evaluating there; members.test.ts's 'a session decides every read under the members load it started, and the next session loads again' fires it too"
			}
		}
	},
	{
		name: 'Navigation',
		code: ['packages/core/src/runtime/router.ts', 'packages/core/src/runtime/router-nav.ts'],
		states: 44865,
		constants: { Pages: '{"p1", "p2", "p3"}', MaxSteps: '5' },
		invariants: ['UnderItsAddress'],
		properties: ['OnlyNewest', 'Joins', 'AsIfNever', 'InPlace'],
		liveness: ['Settles'],
		bugs: [
			{
				name: 'late_lands',
				breaks: 'OnlyNewest',
				what: 'a swap a left visit waited for still commits when the browser runs it, so a page the visitor no longer asked for goes in over the newest one'
			},
			{
				name: 'pop_keeps_load',
				breaks: 'UnderItsAddress',
				what: 'a Back or Forward onto the page on screen leaves the load in flight, so its page swaps in under the address of the page it left'
			},
			{
				name: 'pop_forgets_entry',
				breaks: 'UnderItsAddress',
				what: "a Back or Forward's page goes in, but the router keeps the entry it left as the page's, so its next step reads the wrong page"
			},
			{
				name: 'no_join',
				breaks: 'Joins',
				what: 'a click on the address in flight starts a new navigation, so a double click or a link component clicking again fetches the page twice'
			},
			{
				name: 'cancel_supersedes',
				breaks: 'AsIfNever',
				what: 'a click a beforeNavigate guard cancels still calls off the navigation in flight'
			},
			{
				name: 'cancel_writes_address',
				breaks: 'AsIfNever',
				what: "a click a beforeNavigate guard cancels still writes its link's address as a new entry, so the address bar names a page that never came"
			},
			{
				name: 'refresh_pushes',
				breaks: 'InPlace',
				what: 'a click on a link to the page one is on pushes a second entry of it, so Back shows the same page again'
			},
			{
				name: 'refetch_on_swap',
				breaks: 'Settles',
				what: 'a built page fetches again before its swap, for ever, so the navigation never ends'
			},
			{
				name: 'handoff_keeps_loading',
				breaks: DEADLOCK,
				what: 'a navigation given to the browser stays loading (the page kept on screen: a download, a 204), so it never ends and every later click on its link joins it and is swallowed (#266)'
			}
		],
		today: [],
		rig: {
			sizes: { Pages: '{"p1", "p2"}', MaxSteps: '4' },
			sizes_in_words: "{Pages} pages, {MaxSteps} steps of the visitor's",
			rests: (s) =>
				(s.nav as { kind: string }).kind === 'idle' && (s.stale as unknown[]).length === 0,
			test: 'packages/core/test/browser/formal-navigation.test.ts',
			apart: 'packages/core/test/browser/formal-navigation.test.ts',
			unseen: {}
		}
	},
	{
		name: 'RewriteScan',
		code: [
			'packages/rewrite/src/scan.ts',
			'packages/core/src/open-elements.ts',
			'packages/core/src/markup-walk.ts'
		],
		states: 17339,
		constants: { MaxPieces: '9', MaxDepth: '4' },
		invariants: ['Found', 'NeverSureAndWrong', 'SaidSplit', 'Hidden', 'Safe'],
		properties: [],
		liveness: [],
		owes_nothing:
			"a reader of a streamed page: every step is the page's (a piece of markup written, a chunk sent), and the scan reads each chunk in the step that sends it, so nothing it starts waits on it",
		bugs: [
			{
				name: 'doubt_never_ends',
				breaks: 'Found',
				what: 'a doubt stays on once a table had its text moved out, so every matched element after it is refused for the rest of the page (#2487)'
			},
			{
				name: 'inner_close_ends',
				breaks: 'NeverSureAndWrong',
				what: "any table's end ends the doubt, so a table closed inside a cell of the moved table ends it while the moved table is still open"
			},
			{
				name: 'newest_table_wins',
				breaks: 'NeverSureAndWrong',
				what: 'text moved out of a table inside a cell of a table whose text was moved out already moves the doubt to the inner table, so it ends when the inner table closes'
			},
			{
				name: 'began_while_open_ignored',
				breaks: 'NeverSureAndWrong',
				what: 'a doubt that begins and ends inside a matched element is not seen as it closes, so an element whose table had its text moved out is found'
			},
			{
				name: 'split_found_later',
				breaks: 'SaidSplit',
				what: 'a matched element a chunk boundary cut is read again when it closes in a later chunk, so it is found or refused after it was said split'
			},
			{
				name: 'carry_dropped',
				breaks: 'Hidden',
				what: "a comment a chunk leaves open is not carried into the next chunk, so the next chunk's tags inside the comment are read as elements"
			},
			{
				name: 'safe_in_comment',
				breaks: 'Safe',
				what: 'a chunk that ends inside a comment is said safe, so a script sent after it lands inside the comment'
			}
		],
		today: [],
		rig: {
			sizes: { MaxPieces: '7', MaxDepth: '3' },
			sizes_in_words: '{MaxPieces} pieces of markup, {MaxDepth} elements deep',
			rests: (s) => s.unsent === false && s.hon === false,
			test: 'packages/rewrite/test/formal-rewrite-scan.test.ts',
			apart: 'packages/rewrite/test/formal-rewrite-scan.test.ts',
			bug_sizes: { newest_table_wins: { MaxPieces: '8', MaxDepth: '3' } },
			unseen: {}
		}
	},
	{
		name: 'SignedHop',
		code: [
			'packages/federation/src/wire.ts',
			'packages/federation/src/hop.ts',
			'packages/federation/src/carry.ts',
			'packages/machine/src/nonces.ts'
		],
		states: 135199,
		constants: {
			MaxCalls: '3',
			MaxSends: '3',
			Max: '2',
			Skew: '1',
			MaxTime: '4'
		},
		invariants: [
			'Authentic',
			'OnceEach',
			'RefusedWhenFull',
			'FullSaid',
			'OnlyThePeer',
			'RedirectFails',
			'ClaimsAreDeclared',
			'ClaimsUnobserved'
		],
		properties: [],
		liveness: [],
		owes_nothing:
			"a receiver's check of each signed call and a sender's request to a peer: every step is a caller's, a delivery's, the clock's or the app's, the check and the request each end in the step that makes them, and nothing waits on them",
		bugs: [
			{
				name: 'any_key',
				breaks: 'Authentic',
				what: 'a call signed with a key the receiver does not list is accepted'
			},
			{
				name: 'any_audience',
				breaks: 'Authentic',
				what: 'a call signed for another app is accepted, so one captured there is replayed here'
			},
			{
				name: 'window_wider',
				breaks: 'Authentic',
				what: 'a call signed one tick past the window, either side of the clock, is accepted'
			},
			{
				name: 'older_saves',
				breaks: 'Authentic',
				what: 'a call whose token is bad is accepted when its older headers check, so the token is not checked alone'
			},
			{
				name: 'field_unsigned',
				breaks: 'Authentic',
				what: 'a field the signature covers (the claims, the path or the method) is left out of the older headers’ signed data, so a call with it changed is accepted with the signature kept'
			},
			{
				name: 'no_memory',
				breaks: 'OnceEach',
				what: 'an accepted call is not remembered, so a captured call sent again inside its window is accepted again'
			},
			{
				name: 'per_form',
				breaks: 'OnceEach',
				what: 'the token and the older headers keep apart replay records, so a call accepted in one form is accepted again in the other (#822)'
			},
			{
				name: 'pops_latest',
				breaks: 'OnceEach',
				what: 'the memory’s expiry lets go of the call that ends last in place of the one past its window (its heap out of order), so a live call is forgotten early and accepted again'
			},
			{
				name: 'until_from_clock',
				breaks: 'OnceEach',
				what: 'a call is remembered until the window of the receiver’s clock ends, not that of its signed time, so a call signed ahead is forgotten while still fresh and accepted again'
			},
			{
				name: 'evict_oldest',
				breaks: 'RefusedWhenFull',
				what: 'a full memory forgets its oldest live call to take a new one, so the forgotten call can be replayed (#2312)'
			},
			{
				name: 'never_expires',
				breaks: 'RefusedWhenFull',
				what: 'a call past its window never makes room, so the memory stays full and refuses every new call for good'
			},
			{
				name: 'full_quiet',
				breaks: 'FullSaid',
				what: 'a call refused for a full memory gets its 401 without `federation_replay_full`'
			},
			{
				name: 'follows',
				breaks: 'OnlyThePeer',
				what: "a signed request follows the peer's redirect, so its signature and the visitor's claims reach the redirect's target, which can replay them (#2367)"
			},
			{
				name: 'reads_redirect',
				breaks: 'RedirectFails',
				what: "a redirect is read as the peer's answer, so the request does not fail"
			},
			{
				name: 'claims_by_timing',
				breaks: 'ClaimsAreDeclared',
				what: "the hop's claims carry what the shell happened to decide before the mount (`facts.assignments` whole), so they name varies the peer never declared, miss ones it did, and the peer's cache key depends on read order"
			},
			{
				name: 'claims_observed',
				breaks: 'ClaimsUnobserved',
				what: "building the claims recomputes the declared varies as observed reads, so the shell's page varies on flags only its peer reads"
			}
		],
		today: [],
		rig: {
			sizes: {
				MaxCalls: '1',
				MaxSends: '2',
				Max: '1',
				Skew: '1',
				MaxTime: '2'
			},
			sizes_in_words: '{MaxCalls} call, {MaxSends} deliveries, a memory of {Max}, {MaxTime} ticks',
			rests: (s) => (s.sends as number) >= 2,
			test: 'packages/federation/test/formal-signed-hop.test.ts',
			apart: 'packages/federation/test/formal-signed-hop.test.ts',
			bug_sizes: {
				evict_oldest: { MaxCalls: '2' },
				full_quiet: { MaxCalls: '2' },
				never_expires: { MaxCalls: '2' },
				pops_latest: { MaxCalls: '2', MaxSends: '3', Max: '2' },
				until_from_clock: { MaxTime: '3' }
			},
			unseen: {}
		}
	},
	{
		name: 'PeerMount',
		code: [
			'packages/federation/src/peer.ts',
			'packages/federation/src/hop.ts',
			'packages/federation/src/mount.ts',
			'packages/federation/src/serve.ts',
			'packages/core/src/server/vary-store.ts',
			'packages/core/src/server/vary-memory.ts'
		],
		states: 136541,
		constants: {
			MaxReads: '3',
			MaxChanges: '1',
			MaxPosts: '1',
			Origins: '2'
		},
		invariants: [
			'SharesOneCall',
			'CancelledWhenAllLeft',
			'KeptIsGood',
			'CachedNeverWaits',
			'ByAge',
			'NeverFromBefore',
			'OtherTagsStay',
			'CopyAppliedOnce',
			'FailsOver',
			'PostToFirst',
			'FailureStatus',
			'SaidOnce',
			'PlaceholderFirst',
			'Shows',
			'Released'
		],
		properties: [],
		liveness: ['Settles'],
		bugs: [
			{
				name: 'no_join',
				breaks: 'SharesOneCall',
				what: 'a read that finds a call out for its page starts its own, so every request asks the peer again'
			},
			{
				name: 'leave_keeps_call',
				breaks: 'CancelledWhenAllLeft',
				what: 'a call goes on after every request waiting on it has ended'
			},
			{
				name: 'keep_errpage',
				breaks: 'KeptIsGood',
				what: "the peer's error page (a document whose status is 500) is kept, and served to the next reads"
			},
			{
				name: 'keep_failure',
				breaks: 'KeptIsGood',
				what: 'a failed call is kept, so the next reads get the failure without asking the peer'
			},
			{
				name: 'kept_unread',
				breaks: 'CachedNeverWaits',
				what: 'a read that finds a copy within its ttl asks the peer anyway and waits, so a slow peer delays a cached read'
			},
			{
				name: 'ttl_ignored',
				breaks: 'ByAge',
				what: 'a copy whose ttl ran out is still served, so a read gets a page older than the peer said to keep it'
			},
			{
				name: 'kept_after_notice',
				breaks: 'NeverFromBefore',
				what: 'a thaw notice for a deploy or a publish leaves the copy kept, so reads after it are served the page from before'
			},
			{
				name: 'notice_keeps_call',
				breaks: 'NeverFromBefore',
				what: 'a call out when a notice names its page goes on, and its answer is kept and served when it lands, though the peer may have answered from before the change (#294)'
			},
			{
				name: 'post_end_no_move',
				breaks: 'NeverFromBefore',
				what: 'a POST clears the cache only as it starts, so a read the peer answered from before the POST, landing after it ended, is kept and served (#331)'
			},
			{
				name: 'thaw_drops_all',
				breaks: 'OtherTagsStay',
				what: "a notice for another page drops this page's copy too"
			},
			{
				name: 'copy_reapplied',
				breaks: 'CopyAppliedOnce',
				what: 'a copy of a notice taken already is applied again, and drops what was fetched since'
			},
			{
				name: 'no_failover',
				breaks: 'FailsOver',
				what: 'a call fails when its first origin gives no answer or a 5xx, without asking the next'
			},
			{
				name: 'cut_no_failover',
				breaks: 'FailsOver',
				what: 'a call whose body is cut partway fails at that origin, without asking the next'
			},
			{
				name: 'leave_hops_on',
				breaks: 'CancelledWhenAllLeft',
				what: 'the last read leaves while its call is out before the last origin, and the call goes on to the next origin instead of being cancelled'
			},
			{
				name: 'bodies_left',
				breaks: 'Released',
				what: 'an answer the call does not read (a 503 or 500 before the next origin or at the last, or a refused POST) is neither read nor let go: its body and its connection stay held until they are collected'
			},
			{
				name: 'post_fails_over',
				breaks: 'PostToFirst',
				what: 'a POST the first origin refused with a 503 is sent again to the next, so a form the first may have run is written twice'
			},
			{
				name: 'all_502',
				breaks: 'FailureStatus',
				what: "every failed call is a 502, the peer's own 503 and no answer at all too"
			},
			{
				name: 'failure_quiet',
				breaks: 'SaidOnce',
				what: 'a call that failed is not said, so the peer’s outage leaves no line in the logs'
			},
			{
				name: 'ended_said',
				breaks: 'SaidOnce',
				what: 'a call whose requests all ended (or that a notice or a POST dropped) while it asked its next origin, after the first answered 500 or above, is said as the peer’s failure (`federation_peer_answer_invalid`)'
			},
			{
				name: 'fallback_late',
				breaks: 'PlaceholderFirst',
				what: 'a streamed mount waits for the peer before it sends its placeholder, so a slow peer holds back the first byte'
			},
			{
				name: 'errpage_streamed',
				breaks: 'Shows',
				what: "a streamed mount shows the peer's error page in its slot, under the 200 it already sent, in place of the unavailable card"
			},
			{
				name: 'errpage_200',
				breaks: 'Shows',
				what: "a plain mount renders the peer's error page with a 200"
			},
			{
				name: 'dropped_reader_waits',
				breaks: DEADLOCK,
				what: 'a read whose call a notice or a POST dropped is never told, and waits for ever'
			},
			{
				name: 'retry_forever',
				breaks: 'Settles',
				what: 'a call whose every origin fails starts again at the first, for ever, so the read never ends'
			}
		],
		today: [],
		rig: {
			sizes: {
				MaxReads: '2',
				MaxChanges: '1',
				MaxPosts: '0',
				Origins: '1'
			},
			sizes_in_words:
				'{MaxReads} reads, {MaxChanges} change of the peer, {Origins} origin, no POST',
			rests: (s) => {
				const flight = s.flight as { out: boolean };
				const post = s.post as { out: boolean };
				const rd = s.rd as { st: string }[];
				return !flight.out && !post.out && rd.every((r) => r.st !== 'waiting');
			},
			test: 'packages/federation/test/formal-peer-mount.test.ts',
			apart: 'packages/federation/test/formal-peer-mount.test.ts',
			bug_sizes: {
				post_end_no_move: { MaxPosts: '1' },
				no_failover: { Origins: '2' },
				cut_no_failover: { Origins: '2' },
				leave_hops_on: { Origins: '2' },
				bodies_left: { Origins: '2' },
				post_fails_over: { MaxPosts: '1', Origins: '2' },
				ended_said: { Origins: '2' },
				failure_quiet: { Origins: '2' },
				all_502: { Origins: '2' },
				retry_forever: { Origins: '2' }
			},
			unseen: {}
		}
	},
	{
		name: 'ThawNotices',
		code: ['packages/federation/src/federate.ts', 'packages/machine/src/outbox.ts'],
		states: 741,
		constants: { Peers: '{"p1", "p2"}', MaxTries: '4' },
		invariants: [
			'EveryPeer',
			'TriedUpTo',
			'GiveUpSaid',
			'SaidOnlyMissed',
			'TookMeansApplied',
			'AppliedOnce',
			'KeepsOnlyApplied',
			'MissedNamed'
		],
		properties: [],
		liveness: ['Settles', 'Answered'],
		bugs: [
			{
				name: 'one_queue',
				breaks: 'EveryPeer',
				what: 'the notices share one queue: a publish sends to one peer, and each other peer waits until the send ahead of it ended'
			},
			{
				name: 'one_more_try',
				breaks: 'TriedUpTo',
				what: 'a peer that does not take the notice is tried once more than the policy says'
			},
			{
				name: 'give_up_quiet',
				breaks: 'GiveUpSaid',
				what: 'a peer given up is not said: no `federation_thaw_notice_failed`'
			},
			{
				name: 'said_each_try',
				breaks: 'SaidOnlyMissed',
				what: 'every failed try is said, not only the give-up, so a peer that takes the notice on a later try was said to have missed it, and a peer given up is said more than once (GiveUpSaid breaks too)'
			},
			{
				name: 'refusal_taken',
				breaks: 'TookMeansApplied',
				what: 'a 503 is counted as taken (the answer is not checked), so a peer whose store failed is never sent the notice again'
			},
			{
				name: 'thaw_answered_on_failed_evict',
				breaks: 'TookMeansApplied',
				what: "the peer's invalidate hook swallows its origin evict's failure: the peer answers 200 and keeps the notice's id, nothing was cleared, and the sender never tries it again"
			},
			{
				name: 'no_dedupe',
				breaks: 'AppliedOnce',
				what: 'the peer applies a copy of a notice it applied, so a try sent again after a lost answer clears its pages twice'
			},
			{
				name: 'keep_on_fail',
				breaks: 'KeepsOnlyApplied',
				what: 'the peer keeps the id of a notice its store failed to apply, so the retry is answered as a copy and never applied'
			},
			{
				name: 'missed_wrong',
				breaks: 'MissedNamed',
				what: 'the broadcast names every peer that failed a try, also those that took the notice on a later one'
			},
			{
				name: 'retry_forever',
				breaks: 'Settles',
				what: 'a peer past its last try is tried again, for ever: its send never ends'
			},
			{
				name: 'missed_hangs',
				breaks: 'Answered',
				what: 'the broadcast never answers once a peer was given up, so whoever waits on it waits for ever'
			},
			{
				name: 'wait_never_ends',
				breaks: DEADLOCK,
				what: 'the timer of the wait between tries is never set, so a peer that failed a try is never tried again or given up'
			}
		],
		today: [],
		rig: {
			sizes: { Peers: '{"p1", "p2"}', MaxTries: '4' },
			sizes_in_words: '{Peers} peers, {MaxTries} tries',
			rests: (s) => s.published === false || s.answered === true,
			test: 'packages/federation/test/formal-thaw-notices.test.ts',
			apart: 'packages/federation/test/formal-thaw-notices-apart.test.ts',
			unseen: {
				wait_never_ends:
					'it leaves the design stuck: from where it forks no walk reaches a rest, so none can be drawn. Every wait between tries is walked on the main walks, and code that sets no timer for one is seen there',
				missed_hangs:
					'from where it forks no walk reaches a rest (the broadcast never answers), so none can be drawn. The main walks compare the broadcast’s answer once every send ended'
			}
		}
	},
	{
		name: 'DeployThaw',
		code: [
			'packages/federation/src/serve.ts',
			'packages/federation/src/federate.ts',
			'packages/postrender/src/deploy.ts',
			'packages/postrender/src/postrender.ts'
		],
		states: 893,
		constants: { Peers: '{"p1", "p2"}', Rounds: '10' },
		invariants: [
			'OnlyProducers',
			'NewBuild',
			'AskedOnce',
			'SameId',
			'RoundsCapped',
			'Named',
			'NeverLost',
			'Moved',
			'WarmSeesPrevious',
			'DrainPurged'
		],
		properties: ['SentTo', 'KeepsNewer', 'AfterWait'],
		liveness: ['CheckEnds'],
		bugs: [
			{
				name: 'consumer_sends',
				breaks: 'OnlyProducers',
				what: 'an app that exposes nothing checks the store all the same, and sends its peers a thaw after its own deploy'
			},
			{
				name: 'same_sends',
				breaks: 'NewBuild',
				what: 'a store that saw this build already still sends a thaw, so every restart of an instance clears the peers'
			},
			{
				name: 'asks_each_round',
				breaks: 'AskedOnce',
				what: 'a round tried again asks the store again, which has moved its record to this build, so the thaw owed is dropped'
			},
			{
				name: 'new_id_each_round',
				breaks: 'SameId',
				what: 'each round sends the notice under a new id, so a peer that took it and lost its answer applies it again'
			},
			{
				name: 'resend_all',
				breaks: 'SentTo',
				what: 'a round tried again goes to every peer, also those that took the notice'
			},
			{
				name: 'one_more_round',
				breaks: 'RoundsCapped',
				what: 'the thaw is sent one round past its 10'
			},
			{
				name: 'warn_names_all',
				breaks: 'Named',
				what: 'the warning names every peer, also those that took the notice'
			},
			{
				name: 'store_fail_done',
				breaks: 'NeverLost',
				what: 'a store that fails to answer ends the check done, so the thaw is never sent (#198)'
			},
			{
				name: 'put_lands_lost',
				breaks: 'NeverLost',
				what: 'a store whose write of this build landed and whose answer was then lost is asked again on the retry, hears this build, and ends the check done: the thaw is never sent'
			},
			{
				name: 'writes_over_newer',
				breaks: 'KeepsNewer',
				what: "a store call tried again, after one that failed once it read the record, writes this build over the record a newer build's instance moved to its own since (#2855)"
			},
			{
				name: 'empty_kept',
				breaks: 'Moved',
				what: "a store call tried again, after one that failed once it read the record, finds the record lost and leaves it empty: the next build never drops this one's pages"
			},
			{
				name: 'never_warns',
				breaks: 'NeverLost',
				what: 'the rounds spent end the check without the warning, so no one hears who never took the thaw'
			},
			{
				name: 'retry_early',
				breaks: 'AfterWait',
				what: 'a request tries a failed check again before 30 s passed since the last try'
			},
			{
				name: 'snapshot_after_evict',
				breaks: 'WarmSeesPrevious',
				what: "the snapshot of the build before's pages is written after their evict, so it finds none and `warm` renders nothing for the new build"
			},
			{
				name: 'no_drain_purge',
				breaks: 'DrainPurged',
				what: "the build before's copies are purged at once and at `settledMs` only, so a copy an old instance stored while it drained stays at the edge until its ttl"
			},
			{
				name: 'resend_at_once',
				breaks: 'CheckEnds',
				what: 'peers that missed the round are sent it again at once, without a request or a wait, for ever'
			},
			{
				name: 'round_never_ends',
				breaks: DEADLOCK,
				what: 'a round in which a peer missed the notice never ends, so the check never ends and every request waits on it'
			}
		],
		today: [],
		rig: {
			sizes: { Peers: '{"p1", "p2"}', Rounds: '10' },
			sizes_in_words: '{Peers} peers, {Rounds} rounds',
			rests: (s) => s.phase === 'done',
			test: 'packages/federation/test/formal-deploy-thaw.test.ts',
			apart: 'packages/federation/test/formal-deploy-thaw-apart.test.ts',
			unseen: {
				round_never_ends:
					'it leaves the design stuck: from where it forks no walk reaches a rest, so none can be drawn. Every round that ends with a peer that missed is walked on the main walks'
			}
		}
	},
	{
		name: 'EdgeWalk',
		code: [
			'packages/postrender/src/edge/walk.ts',
			'packages/postrender/src/edge/cloudflare-half.ts',
			'packages/postrender/src/origin-edge.ts',
			'packages/postrender/src/purge.ts',
			'packages/core/src/server/verdict.ts'
		],
		states: 4073,
		constants: {},
		invariants: [
			'EdgeNeverWrongLeaf',
			'KeyIsProof',
			'NodeCannotPublish',
			'NodeNeverPage',
			'ClientKeyStripped',
			'PublicKeyedVariesOnProof',
			'StaleShapeCostsOnly',
			'EdgePurgeReachesVariants',
			'PurgeAfterEvict',
			'MintNeverCached',
			'EdgeMintNotPersisted'
		],
		properties: [],
		liveness: ['EventuallyEdgeHit'],
		bugs: [
			{
				name: 'asserted_keys',
				breaks: 'KeyIsProof',
				what: "origin takes the key's values as given and renders the page for them, so a request whose key names another value is answered public under it"
			},
			{
				name: 'poisoned_by_mismatch',
				breaks: 'EdgeNeverWrongLeaf',
				what: "origin grants an answer whose key names another value than the one it decided, so the edge stores origin's page under a key that names another value (an adversary's node or a forged entry)"
			},
			{
				name: 'grant_without_key_proof',
				breaks: 'NodeCannotPublish',
				what: 'origin grants an answer that came with no `og-key` at all, so a page is public with no key that covers what it read'
			},
			{
				name: 'route_hint_grants',
				breaks: 'NodeCannotPublish',
				what: 'a key made from a CloudFront route node is taken as proof, so a page that also reads a vary the route node leaves out is granted under a key that does not cover it'
			},
			{
				name: 'proof_ignores_source',
				breaks: 'StaleShapeCostsOnly',
				what: "origin compares the key's values and not its source hashes, so a key an edge made with the node before a deploy is granted, and other visitors are put under it by the old split"
			},
			{
				name: 'node_served_as_page',
				breaks: 'NodeNeverPage',
				what: "node and page objects share a key, so the edge keeps a node read's answer where the page's copy goes, and serves it as the page"
			},
			{
				name: 'client_og_key_kept',
				breaks: 'ClientKeyStripped',
				what: "the edge half does not delete the request's own `og-` headers, so origin reads one the client chose"
			},
			{
				name: 'edge_half_bypassed',
				breaks: 'ClientKeyStripped',
				what: 'a request reaches the proved origin through the CDN without the edge half running, so nothing strips the `og-` headers the client chose'
			},
			{
				name: 'unproven_rid_trusted',
				breaks: 'ClientKeyStripped',
				what: 'origin takes `og-rid` as the exposure id from a request on a connection whose edge proof did not hold, so a client chooses its own id'
			},
			{
				name: 'proof_header_unvaried',
				breaks: 'PublicKeyedVariesOnProof',
				what: "a proved public answer carries no `Vary: og-key`, so a cache in front of origin that keys by URL keeps one key's page for every key"
			},
			{
				name: 'purge_by_url_only',
				breaks: 'EdgePurgeReachesVariants',
				what: "the purges name the page's URL, not its resource tag, so every copy under a key with a vary is left"
			},
			{
				name: 'refill_after_purge',
				breaks: 'EdgePurgeReachesVariants',
				what: 'the edge is purged once, so a refill that read the old page before the evict and landed after the purge stays'
			},
			{
				name: 'refill_after_lagged_read',
				breaks: 'EdgePurgeReachesVariants',
				what: "the second purge comes at `maxFillMs` after the evict, without the backend's `lagMs`, so a refill that read a replica still lagging lands after it and stays (#67)"
			},
			{
				name: 'purge_before_evict',
				breaks: 'PurgeAfterEvict',
				what: "the edges are purged before origin evicted its store, so a refill between them reads origin's old copy back"
			},
			{
				name: 'set_cookie_cached',
				breaks: 'MintNeverCached',
				what: "the edge adds the minted `og-vid`'s `Set-Cookie` before it stores the answer, so every visitor served the copy gets that visitor's id"
			},
			{
				name: 'mint_persisted',
				breaks: 'EdgeMintNotPersisted',
				what: 'origin persists state for an `og-vid` the edge minted on the first request, so a visitor who never comes back leaves a record'
			},
			{
				name: 'chain_unlearned',
				breaks: 'EventuallyEdgeHit',
				what: 'the edge never keeps the `og-chain` an answer teaches, so with a wrong node it forwards every request and never serves one itself'
			},
			{
				name: 'fill_hangs',
				breaks: DEADLOCK,
				what: 'a forwarded answer never lands at the edge (no timeout on the origin fetch), so the request waits for ever'
			}
		],
		today: [],
		rig: {
			sizes: {},
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '2 visitors, 1 deploy, 1 content change, 1 seeker',
			rests: (s) => {
				const fill = s.fill as { on: boolean };
				return (
					!fill.on &&
					(s.ev === 'none' || s.ev === 'done') &&
					s.seek !== 'asking' &&
					s.seek !== 'late'
				);
			},
			test: 'packages/postrender/test/formal-edge-walk.test.ts',
			apart: 'packages/postrender/test/formal-edge-walk-apart.test.ts',
			unseen: {
				edge_half_bypassed:
					"a CDN path that reaches origin without the edge half is the CDN's configuration, which each target's `check()` refuses (a Worker route on every path and the WAF rule on the origin hostname, both CloudFront functions on every behaviour to the proved origin; and a request that goes around the emulated edge reaches origin unproven, its `og-` headers ignored, in packages/postrender/test/emulate.test.ts); the rig's requests through the edge always run the half",
				mint_persisted:
					"what origin persists for an id is core's and flags' (the stand-in origin persists nothing); postrender's code holds no state per visitor",
				fill_hangs:
					'it only takes steps away (the fill never lands): no walk of its graph has a step the design without it lacks. The halves bound the origin fetch by `maxFillMs`, checked in their emulator tests'
			}
		}
	},
	{
		name: 'PageFresh',
		code: [
			'packages/core/src/server/vary-store.ts',
			'packages/postrender/src/postrender.ts',
			'packages/postrender/src/fresh.ts',
			'packages/postrender/src/purge.ts',
			'packages/postrender/src/edge/cloudflare-half.ts'
		],
		// 7620 since a refresh that answers 404 evicts the page and purges the edge, as any 404 does,
		// one that ends past its own freshness is not stored, and origin answers the edge's own
		// refresh as any request (it renders when it holds no page fresh or in its swr window, and
		// the edge deletes its copy when a 404 lands).
		states: 7620,
		constants: {},
		invariants: [
			'TtlBoundAcrossTiers',
			'EdgeServesFreshUntilTtl',
			'NotBefore',
			'OneRefresh',
			'NoRefreshAfterClear',
			'CappedByChange',
			'SieOnlyAfterFailure',
			'SieWithoutSwr',
			'GoneNeverStale',
			'SwrOnlyMarked'
		],
		properties: [],
		liveness: [],
		bugs: [
			{
				name: 'stale_after_evict',
				breaks: 'NotBefore',
				what: 'an evict marks the page expired instead of deleting it, so its stale windows still serve the content from before the evict'
			},
			{
				name: 'refresh_t0_after_fetch',
				breaks: 'NotBefore',
				what: "the Cloudflare function takes a fill's start when the fetch answered, not before it, so a fill that read the page before an evict and landed after the second purge is stored (#98)"
			},
			{
				name: 'refresh_per_hit',
				breaks: 'OneRefresh',
				what: 'every stale hit starts a refresh, even while the process runs one for the page'
			},
			{
				name: 'refresh_per_process',
				breaks: 'OneRefresh',
				what: "a refresh ignores the region's lease, so each process refreshes the same stale page at once"
			},
			{
				name: 'refresh_unfenced',
				breaks: 'NoRefreshAfterClear',
				what: 'a refresh that started before an evict writes its page after it, so origin holds the content the evict cleared'
			},
			{
				name: 'uncapped_swr',
				breaks: 'CappedByChange',
				what: 'the stale-while-revalidate end is not capped by `changesAt`, so a page is served stale past it'
			},
			{
				name: 'stale_past_change',
				breaks: 'CappedByChange',
				what: '`FRESH` ages the stale-if-error window without `changesAt`, so an outage past it answers the ended variant instead of the error'
			},
			{
				name: 'sie_without_failure',
				breaks: 'SieOnlyAfterFailure',
				what: 'a page within its stale-if-error window is served stale without a render, though a render would have succeeded'
			},
			{
				name: 'sie_needs_refresh',
				breaks: 'SieWithoutSwr',
				what: 'stale-if-error works only with stale-while-revalidate on, so with swr off a failed render answers the error while the page was within `sie`'
			},
			{
				name: 'sie_after_404',
				breaks: 'GoneNeverStale',
				what: 'a render that answers 404 leaves the page stored, so a later outage brings the deleted page back stale'
			},
			{
				name: 'grant_full_ttl_on_hit',
				breaks: 'TtlBoundAcrossTiers',
				what: 'an edge that ages from its own put is granted the whole ttl on a hit, not what remains, so it serves the page fresh past its read plus ttl (#68)'
			},
			{
				name: 'double_age',
				breaks: 'EdgeServesFreshUntilTtl',
				what: 'the Cloudflare function, which ages from `read`, is granted what remains, so a copy granted at age a goes stale at read + ttl − a (#96)'
			},
			{
				name: 'swr_unmarked_granted',
				breaks: 'SwrOnlyMarked',
				what: 'an edge whose background refreshes are not marked (CloudFront, Akamai) is granted stale-while-revalidate, so origin counts a visitor twice'
			},
			{
				name: 'refresh_hangs',
				breaks: DEADLOCK,
				what: "a refresh's render never settles, so the process's flight and the region's lease are held for ever"
			}
		],
		today: [],
		rig: {
			sizes: {},
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '2 processes, 1 edge of each aging, 1 change, 3 ticks',
			rests: (s) => {
				const refresh = s.refresh as Record<string, { n: number }>;
				const fill = s.fill as { on: boolean };
				return !fill.on && s.purge2 === 0 && Object.values(refresh).every((r) => r.n === 0);
			},
			test: 'packages/postrender/test/formal-page-fresh.test.ts',
			apart: 'packages/postrender/test/formal-page-fresh-apart.test.ts',
			unseen: {
				refresh_hangs:
					"it only takes steps away (a refresh never ends): no walk of its graph has a step the design without it lacks. The refresh's render is bounded by the vary store's ticket timeout, checked in core's VaryTree rig",
				double_age:
					"at the rig's sizes a page is fresh for one tick, so an edge is granted one only at age 0 or past its fresh end: aging it twice moves only an end already past, and no answer differs. `grant_life` giving the Cloudflare function the whole life at any age is postrender's test/fresh.test.ts"
			}
		}
	},
	{
		name: 'KvsPublish',
		code: ['packages/postrender/src/kvs.ts', 'packages/postrender/src/targets/cloudfront.ts'],
		states: 5247,
		constants: {},
		invariants: ['NoLostPut', 'OneWriterWhileLeased', 'SweepAfterDrain', 'PointerAfterNodes'],
		properties: [],
		liveness: ['RepairHeals'],
		bugs: [
			{
				name: 'kvs_409',
				breaks: 'NoLostPut',
				what: "a 409 (the ETag moved under the batch) is counted done, so the batch's puts are dropped without being written"
			},
			{
				name: 'release_other_holder',
				breaks: 'OneWriterWhileLeased',
				what: "the release deletes the lease whoever holds it, so a process whose lease ran out deletes the next holder's, and a third take writes beside it"
			},
			{
				name: 'work_past_lease',
				breaks: 'OneWriterWhileLeased',
				what: 'a process sends a batch without checking that enough of its lease is left, so the lease expires under it and another process takes it and writes too'
			},
			{
				name: 'delete_overtakes_new_build_put',
				breaks: 'SweepAfterDrain',
				what: "node keys are not scoped by build, so the sweep's delete of the old build's node lands after the new build's put of the same key and deletes it"
			},
			{
				name: 'build_prefix_shared',
				breaks: 'SweepAfterDrain',
				what: "two builds' `build8` share a prefix, so the sweep of the old build's keys deletes the new build's node too (#79)"
			},
			{
				name: 'pointer_before_nodes',
				breaks: 'PointerAfterNodes',
				what: "the deploy queues the build pointer before the new build's nodes, so edges move to a build whose nodes are not published, and every request there is private until they are"
			},
			{
				name: 'deep_unrepaired',
				breaks: 'RepairHeals',
				what: 'origin repairs only an edge walk that stopped short of its own, never one that went deeper, so after the page reads fewer varies the edge keeps reading the deeper node'
			},
			{
				name: 'release_skipped',
				breaks: DEADLOCK,
				what: 'a process with its outbox empty keeps the publish lease, so the other region never publishes again until the lease expires'
			}
		],
		today: [],
		rig: {
			sizes: {},
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '2 processes, 1 deploy, a repair each way, 1 sweep',
			rests: (s) => {
				const proc = s.proc as Record<string, string>;
				const out = s.out as Record<string, unknown[]>;
				return (
					Object.values(proc).every((p) => p === 'idle') &&
					Object.values(out).every((o) => o.length === 0)
				);
			},
			test: 'packages/postrender/test/formal-kvs-publish.test.ts',
			apart: 'packages/postrender/test/formal-kvs-publish-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'PeerProbe',
		code: ['packages/federation/src/peer-probe.ts', 'packages/federation/src/tools.ts'],
		states: 253,
		constants: {},
		invariants: [
			'AskedOnce',
			'PagesRead',
			'CatalogRead',
			'InTime',
			'AbortRejects',
			'AnswersUnlessAborted',
			'Released'
		],
		properties: [],
		liveness: ['Settles'],
		bugs: [
			{
				name: 'follows_redirect',
				breaks: 'AskedOnce',
				what: 'a redirect is followed: its target is asked too, so the probe sends a third GET'
			},
			{
				name: 'redirect_none',
				breaks: 'PagesRead',
				what: 'a page endpoint that answers with a redirect reads as unreachable, not as its status'
			},
			{
				name: 'reads_any_status',
				breaks: 'CatalogRead',
				what: 'the catalog body is read whatever its status, so a 404 or a 500 page that happens to hold a catalog is listed'
			},
			{
				name: 'timeout_spares_gets',
				breaks: 'InTime',
				what: 'the time running out does not abort the GETs still out: the probe waits on a slow peer past its time'
			},
			{
				name: 'body_untimed',
				breaks: 'Settles',
				what: "the timeout does not reach the catalog's body: a body that never ends keeps the probe waiting for ever"
			},
			{
				name: 'abort_unreachable',
				breaks: 'AbortRejects',
				what: "the caller's abort reads as no answer: the probe answers unreachable instead of rejecting with the signal's reason"
			},
			{
				name: 'timeout_rejects',
				breaks: 'AnswersUnlessAborted',
				what: 'the time running out rejects the probe as an abort would, instead of answering unreachable'
			},
			{
				name: 'cut_rejects',
				breaks: 'AnswersUnlessAborted',
				what: "a catalog body cut off partway (the connection drops after the headers) rejects the probe with the connection's error, losing the page endpoint's answer, where a cut body is no catalog"
			},
			{
				name: 'keeps_listener',
				breaks: 'Released',
				what: "the listener on the caller's signal is left on it after the probe settled"
			},
			{
				name: 'keeps_timer',
				breaks: 'Released',
				what: "the timeout's timer is left pending after the probe settled"
			},
			{
				name: 'no_timer',
				breaks: DEADLOCK,
				what: 'no timer is set: a peer that never answers keeps the probe waiting for ever'
			}
		],
		today: [],
		rig: {
			sizes: {},
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: "2 GETs, 1 timer, 1 caller's signal (fixed by design)",
			rests: (s) => s.settled !== 'no' || s.called === false,
			test: 'packages/federation/test/formal-peer-probe.test.ts',
			apart: 'packages/federation/test/formal-peer-probe-apart.test.ts',
			unseen: {
				no_timer:
					'it leaves the design stuck: from where it forks no walk reaches a rest, so none can be drawn. The main walks fire the timer the code set, and code that sets none fails there'
			}
		}
	},
	{
		name: 'PeerEndpoint',
		code: ['packages/federation/src/peer.ts', 'packages/federation/src/serve.ts'],
		states: 241,
		constants: { Origins: '2' },
		invariants: ['RenewedOnce', 'FailsOver', 'AnswersAsSaid', 'GoneWithRequest', 'Released'],
		properties: [],
		liveness: ['Settles'],
		bugs: [
			{
				name: 'renews_twice',
				breaks: 'RenewedOnce',
				what: 'a renewal answered expired again is renewed again: the peer is asked a third time'
			},
			{
				name: 'stops_on_500',
				breaks: 'FailsOver',
				what: 'an origin that answers 500 fails the hole, and the next origin is never asked'
			},
			{
				name: 'cut_throws',
				breaks: 'FailsOver',
				what: 'a 200 whose body is cut off partway (or whose time runs out while it is read, or whose visitor leaves then) throws out of the hole: the next origin is never asked, and the platform answers its own 500 with the error unsaid by any federation code; when the visitor has left, the throw also breaks GoneWithRequest'
			},
			{
				name: 'keep_fails',
				breaks: 'AnswersAsSaid',
				what: 'a 204 fails the hole instead of keeping the fallback'
			},
			{
				name: 'outlives_request',
				breaks: 'GoneWithRequest',
				what: 'the ask out is not aborted when the visitor leaves: it runs on, and the next origin may still be asked'
			},
			{
				name: 'bodies_left',
				breaks: 'Released',
				what: 'an answer the hole does not read (a 500 before the next origin, a 403 before the renewal, another status that fails the hole) is neither read nor let go: its body and its connection stay held until they are collected'
			},
			{
				name: 'renews_forever',
				breaks: 'Settles',
				what: 'a renewal answered expired goes back to asking the URL as it came, and so round for ever: the hole never answers'
			}
		],
		today: [],
		rig: {
			sizes: { Origins: '2' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '{Origins} origins, 1 renewal each',
			rests: (s) => s.asked === false || s.result !== 'none',
			test: 'packages/federation/test/formal-peer-endpoint.test.ts',
			apart: 'packages/federation/test/formal-peer-endpoint-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'ScrollHold',
		code: ['packages/core/src/runtime/router-nav.ts'],
		states: 307,
		constants: { Regions: '{"r1", "r2"}' },
		invariants: ['PutBack', 'UntilVisitor', 'AnchoringOff', 'GoneWithVisit'],
		properties: ['EndsOnlyWhen'],
		liveness: ['Ends'],
		bugs: [
			{
				name: 'no_resize_put',
				breaks: 'PutBack',
				what: "a change of the page's size is not put back: a page too short to reach where the visitor left it stays short of it once the rest of it lays out"
			},
			{
				name: 'deaf_to_input',
				breaks: 'UntilVisitor',
				what: "the visitor's wheel, touch, pointer or key does not end the hold, so the page is pulled back from under them"
			},
			{
				name: 'ends_on_first_wake',
				breaks: 'EndsOnlyWhen',
				what: 'the hold ends a frame after the first island above wakes, so one that wakes later grows the page under the visitor'
			},
			{
				name: 'own_scroll_ends',
				breaks: 'EndsOnlyWhen',
				what: "the scroll the hold made itself on a page too short to reach the saved place is heard as the app's, and ends the hold before the page lays out"
			},
			{
				name: 'anchor_left_off',
				breaks: 'AnchoringOff',
				what: "the browser's scroll anchoring stays off once the hold ends, so the page jumps as content above it changes for the rest of the visit"
			},
			{
				name: 'outlives_visit',
				breaks: 'GoneWithVisit',
				what: "the hold is not the visit's: a newer navigation leaves it on, and it pulls the next page to the old place"
			},
			{
				name: 'deadline_waits',
				breaks: 'Ends',
				what: 'SCROLL_HOLD_MS, come while an island above still sleeps, waits another while, and again, so an island whose code failed holds the page for ever'
			},
			{
				name: 'no_deadline',
				breaks: DEADLOCK,
				what: 'no timer bounds the hold: an island above whose code failed to load holds the page for ever'
			}
		],
		today: [],
		rig: {
			sizes: { Regions: '{"r1", "r2"}' },
			// @why the numbers in these words that are not in braces are the rig's own stand-ins, not sizes of the design (test: internal/formal/test/rig-table.test.ts › a size in a rig's words is filled from its sizes, and a number that is none stays as typed)
			sizes_in_words: '{Regions} islands above the saved place, 2 page heights',
			rests: (s) => s.open === false,
			test: 'packages/core/test/browser/formal-scroll-hold.test.ts',
			apart: 'packages/core/test/browser/formal-scroll-hold-apart.test.ts',
			unseen: {
				no_deadline:
					'it leaves the design stuck: from where it forks no walk reaches a rest, so none can be drawn. The main walks fire the timer the code set, and code that sets none fails there'
			}
		}
	},
	{
		name: 'History',
		code: ['packages/core/src/runtime/router.ts', 'packages/core/src/runtime/router-nav.ts'],
		states: 7794,
		constants: { Pages: '{"p1", "p2"}', MaxSteps: '5' },
		invariants: ['ShowsItsAddress', 'OnItsEntry', 'KeepsAppState'],
		properties: [],
		liveness: [],
		bugs: [
			{
				name: 'address_compare',
				breaks: 'ShowsItsAddress',
				what: "a Back or Forward keeps the page on screen whenever the entry's address is the one the router read for it, though the entry showed another page: after the app wrote that page's address over the entry on screen and the router read it there, Back onto the other page's own entry leaves the old page on screen (#2444)"
			},
			{
				name: 'pop_keeps_entry',
				breaks: 'OnItsEntry',
				what: "a Back or Forward that keeps the page on screen leaves the router on the entry it left, so the address bar's entry and the router's differ, and its next step reads the wrong one"
			},
			{
				name: 'drops_app_state',
				breaks: 'KeepsAppState',
				what: "an entry the app wrote, taken over by the router, gets the router's mark in place of the app's own state"
			}
		],
		owes_nothing:
			"every step is the visitor's or the app's, and each navigation is walked whole: Navigation holds the steps of one and their races",
		today: [],
		rig: {
			sizes: { Pages: '{"p1", "p2"}', MaxSteps: '5' },
			sizes_in_words: "{Pages} pages, {MaxSteps} steps of the visitor's or the app's",
			rests: () => true,
			test: 'packages/core/test/browser/formal-history-forks.test.ts',
			apart: 'packages/core/test/browser/formal-history-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'HistoryPlace',
		code: ['packages/core/src/runtime/router.ts'],
		states: 9116,
		constants: { MaxSteps: '5' },
		invariants: ['AtMostOnce', 'MovesNowhere', 'KnowsWhere'],
		properties: [],
		liveness: ['Returns'],
		bugs: [
			{
				name: 'no_own_shortcut',
				breaks: 'MovesNowhere',
				what: "a Back or Forward onto the page's own entry (the visitor steps back from an entry the app pushed) is taken as a step of the visitor's: the page is left, its place kept again, as if it were going"
			},
			{
				name: 'stops_short',
				breaks: 'KnowsWhere',
				what: "the router's own step, landing on the entry it went to after a step the guard let through moved the page on while it was out, ends there: the router says the browser is on the page's entry, the one it left"
			},
			{
				name: 'own_step_judged',
				breaks: 'AtMostOnce',
				what: "the router's own step back, after a guard refused a Back, is judged as the visitor's: the guard is asked again for a step the visitor never made"
			},
			{
				name: 'forgets_key',
				breaks: 'KnowsWhere',
				what: "the router does not know again, by the browser's key, an entry the app wrote its own state over: its own step back onto the page's entry takes it for an entry it never met, and it says the browser is off the page while it is on it"
			},
			{
				name: 'refuse_stays',
				breaks: 'Returns',
				what: 'a Back or Forward the guard refused leaves the browser on the other entry: the address bar and the history stay one entry off the page on screen (#2807)'
			},
			{
				name: 'guesses_own_step',
				breaks: 'AtMostOnce',
				what: "while its own step back is out, the router takes a step that lands where its own would, counted on its lines from where the browser was, for its own, and any other for the visitor's, as it did before #2885: two quick Backs, the second onto an entry the app pushed before the page, and the guard is asked about the router's own step as about the visitor's"
			},
			{
				name: 'ends_on_landing',
				breaks: 'AtMostOnce',
				what: "the router tells its own step back by where it lands, not by its mark: a Back the guard refuses and a quick Forward onto the page's entry are taken for its step, the next Back is let through, and the router's own step, landing late, is judged (#2885)"
			},
			{
				name: 'never_returns',
				breaks: DEADLOCK,
				what: 'the router says it steps back after a refused Back, and never asks the browser to: it waits for its own step for ever'
			}
		],
		today: [],
		rig: {
			sizes: { MaxSteps: '5' },
			sizes_in_words: "{MaxSteps} steps of the visitor's or the app's",
			rests: (s) => (s.line as unknown[]).length === 0,
			test: 'packages/core/test/browser/formal-history-place-forks.test.ts',
			apart: 'packages/core/test/browser/formal-history-place-apart.test.ts',
			unseen: {}
		}
	},
	{
		name: 'SoftRefresh',
		code: [
			'packages/core/src/runtime/router-nav.ts',
			'packages/core/src/runtime/soft-refresh.ts',
			'packages/core/src/runtime/router.ts'
		],
		states: 2964,
		constants: { Pages: '{"p1", "p2"}', MaxCalls: '2', MaxNavs: '2' },
		invariants: ['OfPageOnScreen', 'FetchesOnScreen', 'NewestWins', 'NeverQuiet', 'ReloadsOnce'],
		properties: ['NeverCancels'],
		liveness: ['Settles'],
		bugs: [
			{
				name: 'reload_under_nav',
				breaks: 'NeverCancels',
				what: "a refresh whose answer it cannot merge reloads the page while a click navigation is out, the router's or the browser's load of a page the router handed it: the visitor's click is lost, and the page they left loads again (#2894)"
			},
			{
				name: 'refresh_ends_nav',
				breaks: 'NeverCancels',
				what: 'a refresh ends the click navigation that is out: the visitor stays on the page they clicked away from'
			},
			{
				name: 'nav_spares_refresh',
				breaks: 'OfPageOnScreen',
				what: "a navigation that goes in leaves a refresh out: its answer, the page left's head and data, is merged into the new page (#202)"
			},
			{
				name: 'fetches_coming_page',
				breaks: 'FetchesOnScreen',
				what: 'a refresh during a navigation fetches the page the navigation is still bringing, not the page on screen (#268)'
			},
			{
				name: 'old_answer_lands',
				breaks: 'NewestWins',
				what: "a newer refresh leaves the one before it out: the older answer is merged over the newer refresh's"
			},
			{
				name: 'fail_unsaid',
				breaks: 'NeverQuiet',
				what: 'a refresh that could not fetch the page ends without a word: the page keeps its old data and nobody is told'
			},
			{
				name: 'no_guard',
				breaks: 'ReloadsOnce',
				what: 'a page that keeps answering what a refresh cannot merge reloads on every refresh: the guard that stops a reload loop is gone'
			},
			{
				name: 'held_past_hand_off',
				breaks: 'Settles',
				what: "a navigation handed to the browser leaves a refresh that waits for it waiting: the page it waits for never comes, and its caller's promise never settles"
			},
			{
				name: 'asks_after_abort',
				breaks: 'Settles',
				what: "the page fetch of a refresh a newer one or a navigation ended, its answer aborted, is asked again and again: its caller's promise never settles"
			},
			{
				name: 'stale_hangs',
				breaks: DEADLOCK,
				what: "a refresh a newer one or a navigation ended never settles its caller's promise: an app that awaits `invalidateAll()` waits for ever"
			}
		],
		today: [],
		rig: {
			sizes: { Pages: '{"p1", "p2"}', MaxCalls: '2', MaxNavs: '2' },
			sizes_in_words: '{Pages} pages, {MaxCalls} refreshes, {MaxNavs} navigations',
			rests: (s) =>
				['idle', 'handed'].includes((s.nav as { kind: string }).kind) &&
				(s.call as Array<{ st: string }>).every(
					(c, i) => c.st === 'none' || (s.settled as boolean[])[i] === true
				),
			test: 'packages/core/test/browser/formal-soft-refresh-forks.test.ts',
			apart: 'packages/core/test/browser/formal-soft-refresh-apart.test.ts',
			unseen: {
				asks_after_abort:
					'it never settles a refresh that ended: from where it forks no walk reaches a rest, so none can be drawn. The main walks wait for each ended refresh to settle, and code whose promise never settles fails there',
				stale_hangs:
					'it leaves the design stuck: from where it forks no walk reaches a rest, so none can be drawn. The main walks wait for each ended refresh to settle, and code whose promise never settles fails there'
			}
		}
	},
	{
		name: 'FormContinuity',
		code: [
			'packages/core/src/runtime/form-continuity.ts',
			'packages/core/src/runtime/router-nav.ts'
		],
		states: 1566,
		constants: { Pages: '{"p1", "p2"}', MaxTypes: '2', MaxNavs: '2' },
		invariants: ['EndsWhenLeft'],
		properties: ['AsLeft', 'WhileOpen', 'KeepsNewer'],
		liveness: ['Closes'],
		bugs: [
			{
				name: 'path_only',
				breaks: 'AsLeft',
				what: "a field is saved under the page's path alone: two pages that differ only by their query share their fields, and what was typed on one comes back on the other"
			},
			{
				name: 'restores_asked',
				breaks: 'AsLeft',
				what: 'a navigation that redirects gives back the fields of the page it asked for, not of the page it lands on'
			},
			{
				name: 'keeps_stale',
				breaks: 'AsLeft',
				what: 'a field put back to what the server sent leaves what was saved before in place: an old value comes back after the visitor cleared it'
			},
			{
				name: 'snapshots_at_click',
				breaks: 'AsLeft',
				what: 'the fields are saved at the click, not as the page goes: what the visitor typed while the next page loaded is lost'
			},
			{
				name: 'skips_hydrated',
				breaks: 'WhileOpen',
				what: 'the restore only hears islands that wake later: an island hydrated as the page goes in never gets its field back'
			},
			{
				name: 'misses_waking',
				breaks: 'WhileOpen',
				what: 'the restore only fills islands hydrated as the page goes in: an island that wakes a moment later never gets its field back'
			},
			{
				name: 'late_restore',
				breaks: 'WhileOpen',
				what: 'the restore keeps listening once its window closed: an island that wakes long after gets an old value over what its page now shows'
			},
			{
				name: 'overwrites_typed',
				breaks: 'KeepsNewer',
				what: 'an island that wakes while the window is open gets the saved value over what the visitor typed into its field before it woke (#2898)'
			},
			{
				name: 'window_outlives_page',
				breaks: 'EndsWhenLeft',
				what: "leaving a page for one with no fields saved leaves the restore window open: the fields of the page left are given to the next page's islands as they wake (#235)"
			},
			{
				name: 'rearms',
				breaks: 'Closes',
				what: 'the window waits another while each time it ends with an island still waking: an island that never wakes keeps it open for ever'
			},
			{
				name: 'never_closes',
				breaks: DEADLOCK,
				what: "the window's timer never fires: the restore listens for ever on a page the visitor stays on"
			}
		],
		today: [],
		rig: {
			sizes: { Pages: '{"p1", "p2"}', MaxTypes: '2', MaxNavs: '2' },
			sizes_in_words: '{Pages} pages, {MaxTypes} values typed, {MaxNavs} navigations',
			rests: (s) => !(s.nav as { out: boolean }).out && !(s.window as { open: boolean }).open,
			test: 'packages/core/test/browser/formal-form-continuity-forks.test.ts',
			apart: 'packages/core/test/browser/formal-form-continuity-apart.test.ts',
			unseen: {
				never_closes:
					"it leaves the window open for ever: from where it forks no walk reaches a rest, so none can be drawn. The main walks close each window at the design's step, and code whose timer never fires fails there"
			}
		}
	},
	{
		name: 'PageSheets',
		code: ['packages/core/src/runtime/router-nav.ts', 'packages/rewrite/src/restore.ts'],
		states: 334,
		constants: { Pages: '{"p1", "p2"}', MaxNavs: '2', MaxHoles: '1' },
		invariants: ['InOwnHead', 'OneCopy', 'Finds'],
		properties: ['FullLoad'],
		liveness: ['Ends'],
		bugs: [
			{
				name: 'into_live',
				breaks: 'InOwnHead',
				what: "the restorer moves an incoming page's sheets into the head of the page on screen: they style it before the swap, and stay when the navigation is called off"
			},
			{
				name: 'doubles_hole_sheet',
				breaks: 'OneCopy',
				what: 'the commit adds its own copy of a page sheet a deferred region already lifted into the head: two copies'
			},
			{
				name: 'looks_live_only',
				breaks: 'Finds',
				what: "the restorer looks for an incoming page's sheet only in the head of the page on screen: an element of the next page comes in without its sheet"
			},
			{
				name: 'drops_on_timeout',
				breaks: 'FullLoad',
				what: "a navigation whose restorer takes over 3 s just ends: the visitor's click does nothing"
			},
			{
				name: 'fail_goes_on',
				breaks: 'FullLoad',
				what: 'a navigation whose restorer failed to load swaps its page in unrestored, rather than a full page load'
			},
			{
				name: 'rearms',
				breaks: 'Ends',
				what: 'the wait for the restorer waits another 3 s each time it ends with the restorer still loading: a restorer that never loads holds the navigation for ever'
			},
			{
				name: 'no_timer',
				breaks: DEADLOCK,
				what: 'the wait for the restorer has no timer: a restorer that never loads hangs the navigation'
			}
		],
		today: [],
		rig: {
			sizes: { Pages: '{"p1", "p2"}', MaxNavs: '2', MaxHoles: '1' },
			sizes_in_words: '{Pages} pages, {MaxNavs} navigations, {MaxHoles} deferred region',
			rests: (s) => (s.nav as { phase: string }).phase === 'idle',
			test: 'packages/core/test/browser/formal-page-sheets-forks.test.ts',
			apart: 'packages/core/test/browser/formal-page-sheets-apart.test.ts',
			unseen: {
				no_timer:
					"it only takes a step away (the wait's timer firing) and leaves the wait stuck: its graph has no end, so no plan can be drawn. The main walks fire each wait's timer at the design's step, and code with no timer fails there (no restorer wait timer is pending)"
			}
		}
	},
	{
		name: 'DevtoolsDock',
		code: [
			'packages/devtools/src/devtools/ui.ts',
			'packages/devtools/src/devtools/Devtools.svelte',
			'packages/devtools/src/devtools/PageTab.svelte'
		],
		states: 988,
		constants: {
			Pages: '{"p1", "p2"}',
			Tabs: '{"lens", "page"}',
			MaxClicks: '3',
			MaxMeasures: '2',
			MaxNavs: '2'
		},
		invariants: ['OneLoop', 'Shown'],
		properties: ['OpensAsAsked', 'AsksAgain'],
		liveness: ['Current'],
		bugs: [
			{
				name: 'click_lost',
				breaks: 'OpensAsAsked',
				what: "a click on the launcher while the dev server's own load of the dock's code is out is not kept: the dock comes in closed, and the click did nothing"
			},
			{
				name: 'idle_opens',
				breaks: 'OpensAsAsked',
				what: "the dock opens as its code comes in, though nobody asked: the dev server's own load covers the page with it"
			},
			{
				name: 'fail_sticks',
				breaks: 'AsksAgain',
				what: 'a failed download of the dock leaves the launcher loading: a click asks for nothing more (#201)'
			},
			{
				name: 'close_keeps_loop',
				breaks: 'OneLoop',
				what: 'closing the dock leaves its refresh running: the closed dock re-reads the page every 0.7 s'
			},
			{
				name: 'double_loop',
				breaks: 'OneLoop',
				what: 'a dock that opens as its code comes in starts its refresh twice'
			},
			{
				name: 'tab_lost',
				breaks: 'Shown',
				what: 'pressing the Page tab marks it pressed and leaves the tab before on screen'
			},
			{
				name: 'reads_once',
				breaks: 'Current',
				what: 'the Page tab reads the page once, as it comes on screen: a finding that comes later, or a page the router swaps in, never shows'
			},
			{
				name: 'no_loop_on_start',
				breaks: DEADLOCK,
				what: 'a dock that opens as its code comes in starts no refresh: its Page tab never reads the page again'
			}
		],
		today: [],
		rig: {
			sizes: {
				Pages: '{"p1", "p2"}',
				Tabs: '{"lens", "page"}',
				MaxClicks: '3',
				MaxMeasures: '1',
				MaxNavs: '1'
			},
			sizes_in_words:
				'{Pages} pages, {Tabs} tabs, {MaxClicks} clicks, {MaxMeasures} finding, {MaxNavs} navigation',
			rests: (s) => s.dock !== 'loading',
			test: 'packages/core/test/browser/formal-devtools-dock-forks.test.ts',
			apart: 'packages/core/test/browser/formal-devtools-dock-apart.test.ts',
			unseen: {
				reads_once:
					"it only takes a step away (the refresh's read of the page) and leaves the Page tab as it was: no walk of its graph can tell it from code that reads. The main walks fire each refresh at the design's step, and code that reads once fails there (the tab shows the view before)"
			}
		}
	}
];
