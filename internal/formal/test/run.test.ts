import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { DEADLOCK, MODELS, type Model } from '../src/models.ts';
import { APP_CODE, LEAST, check_models as check_at, formal_modules } from '../src/run.ts';

const MODULES = formal_modules();

/** The modules with one design's text changed by `edit`, which must change it. */
function edited(design: string, edit: (text: string) => string): Record<string, string> {
	const text = MODULES[design]!;
	const next = edit(text);
	assert.notEqual(next, text, `${design}: the edit changed nothing`);
	return { ...MODULES, [design]: next };
}

const model = (name: string): Model => MODELS.find((m) => m.name === name)!;

/** The least sizes, with RegionWake's leaves down to one (`small_wake`), for the tests that run it
 *  small: the tests of the least sizes themselves call `check_at`, with the run's own. */
const SMALL_LEAST = { ...LEAST, RegionWake: { ...LEAST.RegionWake!, MaxLeaves: 1 } };
const check_models = (
	models: readonly Model[],
	modules: Record<string, string>,
	app_code?: Parameters<typeof check_at>[2]
) => check_at(models, modules, app_code, SMALL_LEAST);

const SMALL_WAKE_STATES = 23709;

/** RegionWake with one leave in all (its rig's size): the app-code checks need no more, and its
 *  run takes a fraction of the model's. */
const small_wake = (): Model => {
	const wake = model('RegionWake');
	return {
		...wake,
		constants: { ...wake.constants, MaxLeaves: '1' },
		states: SMALL_WAKE_STATES
	};
};

/** `m`, and RegionWake at one leave in all, for a test that asks only whether the design holds. */
const small = (m: Model): Model => (m.name === 'RegionWake' ? small_wake() : m);

/** A design's `Busy`, made `to` for every one it owes. */
const busy_is = (to: string) => (text: string) =>
	text.replace(/^Busy\((\w+)\) ==\n?(?:.*\n)(?: {4}.*\n)*/m, `Busy($1) == ${to}\n`);

/** A design, with `added` defined before its app steps. */
const before_app = (text: string, added: string): string =>
	text.replace(
		/^App ==/m,
		dedent`
			${added}

			App ==
		`
	);

/** A design's app steps, with one more that is always there and changes nothing. */
const step_that_changes_nothing = (text: string): string =>
	text.replace(
		/^App ==/m,
		dedent`
			App == AppSteps \\/ UNCHANGED vars

			AppSteps ==
		`
	);

/** A design's action `name(h)`, with handler 3 never taking it. */
const never_for_3 = (name: string) => (text: string) =>
	text.replace(
		new RegExp(`^${name}\\(h\\) ==$`, 'm'),
		dedent`
			${name}(h) ==
			    /\\ h # 3
		`
	);

/** A model of a design written in a test, with no properties of its own. */
const made = (
	name: string,
	bugs: Model['bugs'] = [],
	liveness: string[] = [],
	states = 0
): Model => ({
	name,
	code: [],
	constants: {},
	states,
	invariants: [],
	properties: [],
	liveness,
	bugs,
	today: [],
	unrigged: 'a design written in a test'
});

/** What the run does differently by model: each field a model sets (an empty list sets nothing),
 *  and each kind of property its planted bugs break. */
function ways_run(m: Model): string[] {
	const set = Object.entries(m)
		.filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0))
		.map(([k]) => k);
	const breaks = m.bugs.map((b) =>
		b.breaks === DEADLOCK
			? 'breaks: deadlock'
			: m.liveness.includes(b.breaks)
				? 'breaks: liveness'
				: m.properties.includes(b.breaks)
					? 'breaks: property'
					: 'breaks: invariant'
	);
	return [...new Set([...set, ...breaks])].sort();
}

/** For each way the run differs by model, the model with the fewest states that runs it: between
 *  them, every way any model is run, so a check of the runner itself over these is over all of it,
 *  and its cost does not grow with each model added. */
const EVERY_WAY: readonly Model[] = [
	...new Set(
		MODELS.flatMap(ways_run).map(
			(way) =>
				MODELS.filter((m) => ways_run(m).includes(way)).sort(
					(a, b) => small(a).states - small(b).states
				)[0]!
		)
	)
];

describe('pnpm formal', () => {
	it('checks the runner over a model for every way any model is run', () => {
		const covered = new Set(EVERY_WAY.flatMap(ways_run));
		assert.deepEqual([...covered].sort(), [...new Set(MODELS.flatMap(ways_run))].sort());
		assert.ok(EVERY_WAY.length > 1, 'one model cannot run every way');
	});

	for (const m of EVERY_WAY) {
		it(`gives the same verdicts and traces for ${m.name} with a step that changes nothing`, () => {
			const clean = check_models([small(m)], MODULES);
			assert.ok(clean.traces.size > 0, `${m.name}: no planted bug caught at these sizes`);
			const out = check_models([small(m)], edited(m.name, step_that_changes_nothing));
			assert.deepEqual(out.failures, clean.failures);
			assert.deepEqual([...out.traces.keys()], [...clean.traces.keys()]);
			for (const b of m.bugs) {
				if (m.liveness.includes(b.breaks)) continue;
				const file = `${m.name}.${b.name}.txt`;
				assert.equal(out.traces.get(file), clean.traces.get(file), file);
			}
		});
	}

	for (const m of MODELS) {
		if (m.owes_nothing === undefined) {
			it(`fails ${m.name} when nothing is ever busy, though owed steps are taken`, () => {
				const out = check_models([small(m)], edited(m.name, busy_is('FALSE')));
				assert.match(
					out.failures[0] ?? '',
					new RegExp(`^${m.name}: the design does not hold: invariant(-init)? BusyWhileOwed`)
				);
			});

			it(`fails ${m.name} when everything is always busy`, () => {
				const out = check_models([small(m)], edited(m.name, busy_is('TRUE')));
				assert.match(out.failures[0] ?? '', new RegExp(`^${m.name}: the design does not hold`));
			});
		}
	}

	it('fails Scope when a close inside a close stands still instead of returning', () => {
		const out = check_models(
			[model('Scope')],
			edited('Scope', (text) =>
				text.replace(/^CloseReturns ==$/m, 'Returning ==').replace(
					/^App ==$/m,
					dedent`
						CloseReturns ==
						    IF Len(stack) > 1
						    THEN stack # <<>> /\\ Top.phase = "cleanups" /\\ Top.list = <<>> /\\ UNCHANGED vars
						    ELSE Returning

						App ==
					`
				)
			)
		);
		assert.match(out.failures[0] ?? '', /^Scope: the design does not hold/);
	});

	for (const step of ['WorkSettled', 'TakenBack'])
		it(`fails Mailbox when ${step} never comes for one handler, with its liveness property and with none`, () => {
			const mailbox = model('Mailbox');
			const modules = edited('Mailbox', never_for_3(step));
			const out = check_models([mailbox], modules);
			assert.match(out.failures[0] ?? '', /^Mailbox: the design does not hold/);
			const blind = check_models(
				[
					{
						...mailbox,
						liveness: [],
						bugs: mailbox.bugs.filter((b) => b.breaks !== 'GetsItsTurn'),
						unread: {
							'MailboxPromise!AsksATurn': 'a test: its liveness property left out',
							'MailboxPromise!GetsATurn': 'a test: its liveness property left out'
						}
					}
				],
				modules
			);
			assert.match(
				blind.failures[0] ?? '',
				/^Mailbox: the design does not hold: invariant GoesOnOrRests/
			);
		});

	/** Lock, with `added` as one more line of its `Init`. */
	const lock_init = (added: string) =>
		edited('Lock', (text) => text.replace(/^ {4}\/\\ aborted = \{\}$/m, `$&\n    /\\ ${added}`));

	it('fails a design whose Init is empty only when no bug is planted, and says so', () => {
		const out = check_models([model('Lock')], lock_init('Bugs # {}'));
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla reads Bugs: only Planted.tla reads which bugs a run plants; a design asks Bug("name") of one of its planted bugs'
		]);
	});

	it('fails a bug planted in Init that leaves its run no state, and says so', () => {
		const out = check_models([model('Lock')], lock_init('~Bug("lifo")'));
		assert.deepEqual(out.failures, [
			'Lock: planted bug lifo leaves the design no state to start from (0 states): its run checks nothing'
		]);
	});

	it('runs a design that reads Bug in Init where it changes no initial state', () => {
		const out = check_models([model('Lock')], lock_init('Bug("lifo") \\/ TRUE'));
		assert.deepEqual(out.failures, []);
	});

	/** Lock, with its `Init` line `asks = 0` made `asks \in IF <gate> THEN {0, 1} ELSE {0}`. */
	const lock_asks_from = (gate: string, before = '') =>
		edited('Lock', (text) =>
			text
				.replace(/^Init ==$/m, `${before}Init ==`)
				.replace(/^ {4}\/\\ asks = 0$/m, `    /\\ asks \\in IF ${gate} THEN {0, 1} ELSE {0}`)
		);

	const STARTS_ELSEWHERE =
		"Lock: planted bug lifo starts from a state the design with no bug planted never starts from (invariant-init StartsAsTheDesign): each planted run starts from the design's own initial states";

	it('fails a bug planted in Init through a definition, and says so', () => {
		const out = check_models([model('Lock')], lock_asks_from('Gate', 'Gate == Bug("lifo")\n\n'));
		assert.deepEqual(out.failures, [STARTS_ELSEWHERE]);
	});

	it('fails a bug planted in Init after a comment at the start of a line, and says so', () => {
		const out = check_models(
			[model('Lock')],
			edited('Lock', (text) =>
				text.replace(
					/^ {4}\/\\ asks = 0$/m,
					'\\* the asks a run starts with\n    /\\ asks \\in IF Bug("lifo") THEN {0, 1} ELSE {0}'
				)
			)
		);
		assert.deepEqual(out.failures, [STARTS_ELSEWHERE]);
	});

	it('fails a design that passes Bug to another operator, and says so', () => {
		const out = check_models(
			[model('Lock')],
			lock_asks_from('Apply(Bug, "lifo")', 'Apply(F(_), v) == F(v)\n\n')
		);
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla reads Bug other than as Bug("name") (Bug,): a design asks Bug("name") of one of its planted bugs, by name'
		]);
	});

	it('fails a design that asks Bug of anything but a bug by name, and says so', () => {
		const out = check_models(
			[model('Lock')],
			edited('Lock', (text) => text.replace('Bug("lifo")', 'Bug(o)'))
		);
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla reads Bug other than as Bug("name") (Bug(o)): a design asks Bug("name") of one of its planted bugs, by name'
		]);
	});

	/** RegionHole, with its fetch's landing `Lands(f, outcome)` first asked `gate`, after `before`. */
	const lands_when =
		(gate: string, before = '') =>
		(text: string) =>
			text.replace(/^Lands\(f, outcome\) ==$/m, `${before}Lands(f, outcome) ==\n    /\\ ${gate}`);

	/** Every planted bug of RegionHole that a fetch's failure shows. */
	const CAN_FAIL =
		'CanFail == Bug("retry_over_answer") \\/ Bug("fail_shows_fallback") \\/ Bug("fail_untold") \\/ Bug("retry_timer_lost") \\/ Bug("leave_keeps_retry") \\/ Bug("twin_keeps_retry")\n\n';

	const TAKEN_WITH_BUG =
		/^RegionHole: Lands\(o\[2\], outcome\) at <<\d, "failed">> changes the state with planted bug \w+ where the design with no bug planted cannot take it \(bug_adds_step\)/;
	const NEVER_FAILS =
		/^RegionHole: with no bug planted, Lands\(o\[2\], outcome\) at <<\d, "failed">> never changes the state \(never_taken\)/;

	it('fails a design whose fetch fails only when a planted bug lets it, where the design itself never tells a fetch out of tries, by the step and the bug', () => {
		const out = check_models(
			[model('RegionHole')],
			edited('RegionHole', (text) =>
				lands_when(
					'outcome # "failed" \\/ CanFail',
					CAN_FAIL
				)(text).replace(
					`/\\ told' = (hole' = "failed" /\\ ~Bug("fail_untold"))`,
					`/\\ told' = IF tries + 1 >= MaxTries /\\ answer = "none" THEN FALSE ELSE (hole' = "failed" /\\ ~Bug("fail_untold"))`
				)
			)
		);
		assert.ok(
			out.failures.some((f) => NEVER_FAILS.test(f)),
			out.failures.join('\n')
		);
		assert.ok(
			out.failures.some((f) => TAKEN_WITH_BUG.test(f)),
			out.failures.join('\n')
		);
	});

	it('fails a design whose fetch fails with nothing on screen only when a planted bug lets it, though it fails with an answer up, by the step and the bug', () => {
		const out = check_models(
			[model('RegionHole')],
			edited(
				'RegionHole',
				lands_when('outcome # "failed" \\/ CanFail \\/ answer # "none"', CAN_FAIL)
			)
		);
		assert.ok(!out.failures.some((f) => NEVER_FAILS.test(f)), out.failures.join('\n'));
		assert.ok(
			out.failures.some((f) => TAKEN_WITH_BUG.test(f)),
			out.failures.join('\n')
		);
	});

	it('fails a design one of whose steps never changes the state at some value with no bug planted, by the step and the value', () => {
		const out = check_models(
			[model('RegionHole')],
			edited('RegionHole', lands_when('outcome # "kept"'))
		);
		assert.deepEqual(
			out.failures.map((f) => f.split(/ \(never_taken\)|: what a model checks/)[0]),
			[
				'RegionHole: with no bug planted, the design has 10637 states at its sizes, and its model says 11183',
				'RegionHole: with no bug planted, Lands(o[2], outcome) at <<1, "kept">> never changes the state',
				'RegionHole: with no bug planted, Lands(o[2], outcome) at <<2, "kept">> never changes the state'
			]
		);
	});

	it('fails a design whose app or owed steps read a planted bug outside the steps they name, by the step', () => {
		const out = check_models(
			[model('RegionHole')],
			edited('RegionHole', (text) =>
				text.replace(/^ {4}\\\/ Remints$/m, '    \\/ ~Bug("late_paints") /\\ Remints')
			)
		);
		assert.deepEqual(
			out.failures.map((f) => f.split(':').slice(0, 2).join(':')),
			['RegionHole: App reads Bug outside the steps it names (~Bug("late_paints") /\\ Remints)']
		);
	});

	it('fails a design whose run with no bug planted finds no state, and says so', () => {
		const out = check_models([model('Lock')], lock_init('FALSE'));
		assert.equal(
			out.failures[0],
			'Lock: with no bug planted, the design has no state to start from (0 states): its run checks nothing'
		);
	});

	it('fails a design whose fairness names a step of the app, and says so', () => {
		const out = check_models(
			[model('Mailbox')],
			edited('Mailbox', (text) => before_app(text, 'Fair == WF_vars(AppPosts(1))'))
		);
		assert.deepEqual(out.failures, [
			'Mailbox: Mailbox.tla states fairness itself (WF_...): the run builds it, weak fairness on each OwedBy(o) and nothing else, so it is only ever on what the design owes'
		]);
	});

	it('fails fairness written in a module the design reads, and says so', () => {
		const out = check_models(
			[model('Lock')],
			edited('Prelude', (text) => text.replace(/^====$/m, 'Fair(v, A) == WF_v(A)\n===='))
		);
		assert.deepEqual(out.failures, [
			'Lock: Prelude.tla states fairness itself (WF_...): the run builds it, weak fairness on each OwedBy(o) and nothing else, so it is only ever on what the design owes'
		]);
	});

	it('fails a design whose Busy reads what is enabled, and says so', () => {
		const out = check_models(
			[model('Lock')],
			edited('Lock', busy_is('ENABLED <<OwedBy(o)>>_vars'))
		);
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla reads ENABLED: only the run reads what is enabled, so Busy or a property written from it says nothing of its own; write it from the state'
		]);
	});

	it('runs a Busy written through other definitions as any other', () => {
		const out = check_models(
			[model('Lock')],
			edited('Lock', (text) =>
				busy_is('Holds(o) \\/ Waits(o)')(text).replace(
					/^Busy\(o\) ==/m,
					dedent`
						Holds(o) == tok[o] # 0
						Waits(o) == Queued(o)
						Busy(o) ==
					`
				)
			)
		);
		assert.deepEqual(out.failures, []);
	});

	it('fails a design that writes its own Rests, however it is spaced, or in a module it extends, and says so', () => {
		const lock = model('Lock');
		const rests = 'Rests == cur = 0 /\\ queue = <<>> /\\ UNCHANGED vars';
		for (const written of [
			rests,
			rests.replace(' ==', '=='),
			rests.replace(' ==', '  =='),
			rests.replace(' ==', '\n    ==')
		]) {
			const out = check_models(
				[lock],
				edited('Lock', (text) => before_app(text, written))
			);
			assert.deepEqual(out.failures, [
				'Lock: Lock.tla defines Rests itself: the run builds Owed, Rests, Next and Spec from App, Owers, OwedBy and Busy, and every rule it holds the design to'
			]);
		}
		const out = check_models(
			[lock],
			edited('Prelude', (text) => text.replace(/^====$/m, 'Rests == TRUE\n===='))
		);
		assert.deepEqual(out.failures, [
			'Lock: Prelude.tla defines Rests itself: the run builds Owed, Rests, Next and Spec from App, Owers, OwedBy and Busy, and every rule it holds the design to'
		]);
	});

	it('fails two owed that pass their work back and forth for ever, each briefly done on every lap', () => {
		const modules = {
			...MODULES,
			PingPong: dedent`
				---- MODULE PingPong ----
				EXTENDS Naturals, Planted
				VARIABLES turn, laps
				vars == <<turn, laps>>
				Init == turn = 0 /\\ laps = 0
				Serves == turn = 0 /\\ turn' = 1 /\\ UNCHANGED laps
				Passes(o) == turn = o /\\ turn' = (IF Bug("drops") THEN 0 ELSE 3 - o) /\\ laps' = (laps + 1) % 2
				App == Serves
				Owers == {1, 2}
				Busy(o) == turn = o
				OwedBy(o) == Passes(o)
				====
			`
		};
		const out = check_models(
			[made('PingPong', [{ name: 'drops', breaks: DEADLOCK, what: 'a pass drops the work' }])],
			modules
		);
		assert.match(
			out.failures[0] ?? '',
			/^PingPong: the design does not hold: action-property OnlyTheAppStartsWork/
		);
	});

	it('fails a Busy copied from the guards of what is owed, where a planted bug shows it hides a stuck state', () => {
		const modules = {
			...MODULES,
			Job: dedent`
				---- MODULE Job ----
				EXTENDS Naturals, Planted
				VARIABLES work, ready
				vars == <<work, ready>>
				Init == work = "idle" /\\ ready = FALSE
				Starts == work = "idle" /\\ work' = "busy" /\\ UNCHANGED ready
				Readies == work = "busy" /\\ ~ready /\\ ~Bug("never_ready") /\\ ready' = TRUE /\\ UNCHANGED work
				Ends == work = "busy" /\\ ready /\\ work' = "done" /\\ UNCHANGED ready
				App == Starts
				Owers == {"job"}
				Busy(o) ==
				    \\/ work = "busy" /\\ ~ready /\\ ~Bug("never_ready")
				    \\/ work = "busy" /\\ ready
				OwedBy(o) == Readies \\/ Ends
				P == INSTANCE JobPromise
				JobEnds == P!Works(work) ~> P!Done(work)
				====
			`,
			JobPromise: dedent`
				---- MODULE JobPromise ----
				Works(work) == work = "busy"
				Done(work) == work = "done"
				====
			`
		};
		const bugs = [
			{
				name: 'never_ready',
				breaks: 'JobEnds',
				what: 'the work is never ready'
			}
		];
		const out = check_models([made('Job', bugs, ['JobEnds'], 4)], modules);
		assert.deepEqual(out.failures, [
			'Job: planted bug never_ready breaks JobEnds and passes every safety check, yet WhatStartedEnds holds (ok): Busy is narrower than the work that started, so a stuck state would rest'
		]);
		const honest = {
			...modules,
			Job: modules.Job.replace(/^Busy\(o\) ==\n(?: {4}.*\n)+/m, 'Busy(o) == work = "busy"\n')
		};
		assert.deepEqual(check_models([made('Job', bugs, ['JobEnds'], 4)], honest).failures, []);
	});

	it('fails a Mailbox whose Busy is copied from the guards of what each handler is owed', () => {
		const out = check_models(
			[model('Mailbox')],
			edited('Mailbox', busy_is('pc[h] \\in {"running", "waiting", "settled"}'))
		);
		assert.match(out.failures[0] ?? '', /^Mailbox: the design does not hold/);
	});

	it('fails a design whose owed steps go round for ever without ending, with no liveness property of its own', () => {
		const scope = model('Scope');
		const out = check_models(
			[
				{
					...scope,
					liveness: [],
					bugs: scope.bugs.filter((b) => b.breaks !== 'ClosesReturn'),
					unread: { 'ScopePromise!AllRan': 'a test: its liveness property left out' }
				}
			],
			edited('Scope', (text) => text.replace('Bug("close_spins")', 'TRUE'))
		);
		assert.match(out.failures[0] ?? '', /^Scope: the design does not hold: liveness/);
	});

	it('fails Waits when a machine moves after stop()', () => {
		const out = check_models(
			[model('Waits')],
			edited('Waits', (text) =>
				text.replace(/^ {4}\/\\ ~stopped\n {4}\/\\ t \\in Steps/m, '    /\\ t \\in Steps')
			)
		);
		assert.match(out.failures[0] ?? '', /^Waits: the design does not hold/);
	});

	it('fails Queue when the deadline timer never fires, though every holder releases', () => {
		const out = check_models(
			[model('Queue')],
			edited('Queue', (text) =>
				text.replace(/^DeadlineComes\(j\) ==$/m, 'DeadlineComes(j) ==\n    /\\ FALSE')
			)
		);
		assert.ok(
			out.failures.some((f) => /^Queue: .*does not hold/.test(f)),
			out.failures.join('\n')
		);
	});

	it('fails fair_only_on that names all of Owers, and says so', () => {
		const queue = model('Queue');
		const out = check_models([{ ...queue, fair_only_on: { TimedWaiterServed: 'Owers' } }], MODULES);
		assert.ok(
			out.failures.includes(
				"Queue: fair_only_on gives TimedWaiterServed fairness on Owers, which is all of Owers: its run checks nothing the design's own run does not; name a part of Owers"
			),
			out.failures.join('\n')
		);
	});

	it('fails a design that owes nothing when its model does not say why', () => {
		const lock = model('Lock');
		const out = check_models(
			[
				{
					...lock,
					liveness: [],
					bugs: lock.bugs.filter((b) => b.breaks !== 'WaiterServed'),
					unread: { 'LockPromise!Served': 'a test: its liveness property left out' }
				}
			],
			edited('Lock', (text) =>
				text
					.replace(/^Owers == Owners$/m, 'Owers == {}')
					.replace(/^App ==$/m, 'App ==\n    \\/ \\E o \\in Owners : Frees(o)')
			)
		);
		assert.deepEqual(out.failures, [
			'Lock: Lock.tla owes nothing (Owers is {}), and its model does not say why (owes_nothing): a design with anything in flight owes that it ends'
		]);
	});

	it('fails a design that writes its own Spec, and says so', () => {
		const out = check_models(
			[model('Queue')],
			edited('Queue', (text) => before_app(text, 'Spec == Init /\\ [][App]_vars'))
		);
		assert.deepEqual(out.failures, [
			'Queue: Queue.tla defines Spec itself: the run builds Owed, Rests, Next and Spec from App, Owers, OwedBy and Busy, and every rule it holds the design to'
		]);
	});

	it('fails a model whose every planted progress bug also breaks a safety property', () => {
		const queue = model('Queue');
		const out = check_models(
			[
				{
					...queue,
					bugs: queue.bugs.filter(
						(b) => b.name !== 'release_refused_while_waited' && b.name !== 'timer_never_fires'
					)
				}
			],
			MODULES
		);
		assert.ok(
			out.failures.some((f) => /^Queue: no planted bug .* passes every safety check/.test(f)),
			out.failures.join('\n')
		);
	});

	it('fails a model none of whose planted bugs leaves it stuck or breaks a liveness property', () => {
		const lock = model('Lock');
		const progress = new Set(['deadlock', ...lock.liveness]);
		const out = check_models(
			[{ ...lock, bugs: lock.bugs.filter((b) => !progress.has(b.breaks)) }],
			MODULES
		);
		assert.ok(
			out.failures.some((f) => f.startsWith('Lock: no planted bug leaves it stuck')),
			out.failures.join('\n')
		);
	});
	it('fails a design whose app can do nothing inside its own code, by the move it cannot take', () => {
		const out = check_models(
			[small_wake()],
			edited('RegionWake', (text) =>
				text.replace(/^AppActs == .*$/m, 'AppActs == call.kind = "none" /\\ ~Pending')
			)
		);
		assert.match(
			out.failures[0] ?? '',
			/^RegionWake: the app cannot (leave|put back|touch|navigate away) exactly where the docs let it \(AppMay_\w+\)/
		);
	});

	it('fails a design whose component can never throw, by the move it cannot take', () => {
		const out = check_models(
			[small_wake()],
			edited('RegionWake', (text) =>
				text.replace(/^Mounts\(r, ok\) ==$/m, 'Mounts(r, ok) ==\n    /\\ ok')
			)
		);
		assert.match(
			out.failures[0] ?? '',
			/^RegionWake: the app cannot throw exactly where the docs let it \(AppMay_throw\)/
		);
	});

	it('fails a move APP_CODE lists that the run gives no effect, a model limiting a move APP_CODE does not list, and a limit that reads the app code running, by the move', () => {
		const wake = small_wake();
		const listed = APP_CODE.RegionWake!;
		assert.deepEqual(
			check_models([wake], MODULES, {
				RegionWake: { ...listed, moves: [...listed.moves, 'sing'] }
			}).failures,
			[
				'RegionWake: APP_CODE lists the move sing, and the run gives it no effect (APP_MOVES): a move is checked by what it does, which the run says, never the model'
			]
		);
		const limits = { ...wake.app_calls!.limits, sing: 'TRUE' };
		assert.deepEqual(
			check_models([{ ...wake, app_calls: { ...wake.app_calls!, limits } }], MODULES).failures,
			['RegionWake: app_calls limits sing, which is no move APP_CODE lists for it']
		);
		for (const limit of ['call.n # 2', 'AppCode # "mount"', '~InAppCall \\/ TRUE'])
			assert.match(
				check_models(
					[
						{
							...wake,
							app_calls: {
								...wake.app_calls!,
								limits: { ...wake.app_calls!.limits, leave: limit }
							}
						}
					],
					MODULES
				).failures.join('\n'),
				/^RegionWake: app_calls limits leave by (call|AppCode|InAppCall), which is no size of the model \(it reads call/,
				limit
			);
	});

	it('fails a size that is no variable of the design, and one that is the app code running, by the size', () => {
		const wake = small_wake();
		for (const [size, why] of [
			['leaves', 'which is no variable of the design'],
			['call', 'which is the app code running']
		] as const)
			assert.deepEqual(
				check_models(
					[
						{
							...wake,
							app_calls: {
								...wake.app_calls!,
								sizes: [...wake.app_calls!.sizes, size]
							}
						}
					],
					MODULES
				).failures.map((f) => f.split(':').slice(0, 2).join(':')),
				[`RegionWake: app_calls counts ${size} among its sizes, ${why}`]
			);
	});

	it('fails a limit that reads the app code running through a definition of its own, by the definition', () => {
		const wake = small_wake();
		const aliased = edited('RegionWake', (text) =>
			text.replace(
				/^AppCode == call\.kind$/m,
				dedent`
					AppCode == call.kind
					NotSecond == ~(call.kind = "mount" /\\ call.n = 1)
					SecondHand == NotSecond
				`
			)
		);
		for (const name of ['NotSecond', 'SecondHand'])
			assert.match(
				check_models(
					[
						{
							...wake,
							app_calls: {
								...wake.app_calls!,
								limits: {
									...wake.app_calls!.limits,
									leave: `left < MaxLeaves /\\ ${name}`
								}
							}
						}
					],
					aliased
				).failures.join('\n'),
				new RegExp(
					`^RegionWake: app_calls limits leave by ${name}, which is no size of the model \\(it reads call;`
				),
				name
			);
	});

	it('fails a limit that reads a variable no size of the model counts, though it tracks the app code running, by the variable', () => {
		const wake = small_wake();
		const no_leave_while_waking = edited('RegionWake', (text) =>
			text.replace(/^Leaves\(r\) ==$/m, 'Leaves(r) ==\n    /\\ ~(InAppCall /\\ wake[r] = "waking")')
		);
		assert.ok(
			check_models([wake], no_leave_while_waking).failures.some((f) =>
				f.startsWith(
					'RegionWake: the app cannot leave exactly where the docs let it (AppMay_leave)'
				)
			)
		);
		const limits = {
			...wake.app_calls!.limits,
			leave: 'left < MaxLeaves /\\ wake[r] # "waking"'
		};
		assert.match(
			check_models(
				[{ ...wake, app_calls: { ...wake.app_calls!, limits } }],
				no_leave_while_waking
			).failures.join('\n'),
			/^RegionWake: app_calls limits leave by wake, which is no size of the model/
		);
	});

	it('fails a limit that reads other state through a definition whose body starts at the start of a line, by the definition', () => {
		const wake = small_wake();
		const unindented = edited('RegionWake', (text) =>
			before_app(
				text,
				dedent`
					StillOut(r) ==
					IF wake[r] = "waking" THEN FALSE ELSE TRUE
				`
			)
		);
		assert.match(
			check_models(
				[
					{
						...wake,
						app_calls: {
							...wake.app_calls!,
							limits: {
								...wake.app_calls!.limits,
								leave: 'left < MaxLeaves /\\ StillOut(r)'
							}
						}
					}
				],
				unindented
			).failures.join('\n'),
			/^RegionWake: app_calls limits leave by StillOut, which is no size of the model \(it reads wake;/
		);
	});

	for (const [move, limit] of [
		['leave', 'left < MaxLeaves /\\ visit[r] < MaxVisits'],
		['put_back', 'visit[r] < MaxVisits']
	] as const)
		it(`fails a limit of sizes alone that refuses where the design's own app step can still ${move.replace('_', ' ')}, by the move`, () => {
			const wake = model('RegionWake');
			const out = check_models(
				[
					{
						...wake,
						bugs: [],
						app_calls: {
							...wake.app_calls!,
							limits: { ...wake.app_calls!.limits, [move]: limit }
						}
					}
				],
				MODULES
			);
			assert.ok(
				out.failures.some((f) =>
					f.startsWith(
						`RegionWake: the app cannot ${move.replace('_', ' ')} exactly where the docs let it (AppMay_${move})`
					)
				),
				out.failures.join('\n')
			);
		});

	for (const [action, move] of [
		['Fires(r)', 'touch'],
		['Leaves(r)', 'leave'],
		['Connects(r)', 'put back'],
		['NavigatesAway', 'navigate away']
	] as const)
		it(`fails a design whose ${action} is never taken inside app code, though a throw or a return is, by the move (${move})`, () => {
			const out = check_models(
				[small_wake()],
				edited('RegionWake', (text) =>
					text.replace(
						new RegExp(`^${action.replace(/[()]/g, '\\$&')} ==$`, 'm'),
						`${action} ==\n    /\\ ~InAppCall`
					)
				)
			);
			assert.ok(
				out.failures.some((f) =>
					f.startsWith(
						`RegionWake: the app cannot ${move} exactly where the docs let it (AppMay_${move.replace(' ', '_')})`
					)
				),
				out.failures.join('\n')
			);
		});

	for (const [what, action, guard, move] of [
		[
			'a leave outside app code while its region wakes',
			'Leaves(r)',
			'(InAppCall \\/ wake[r] # "waking")',
			'leave'
		],
		['a navigation outside app code', 'NavigatesAway', 'InAppCall', 'navigate away']
	] as const)
		it(`fails a design that refuses ${what}, by the move`, () => {
			const out = check_models(
				[small_wake()],
				edited('RegionWake', (text) =>
					text.replace(
						new RegExp(`^(${action.replace(/[()]/g, '\\$&')} ==\\n    /\\\\ AppActs)$`, 'm'),
						`$1\n    /\\ ${guard}`
					)
				)
			);
			assert.ok(
				out.failures.some((f) =>
					f.startsWith(
						`RegionWake: the app cannot ${move} exactly where the docs let it (AppMay_${move.replace(' ', '_')})`
					)
				),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	for (const property of ['WakeSettles', 'FailedKeepsMarkup'])
		for (const [how, domain, said] of [
			['by name', '{"r1"}', 'RegionWake: RegionWake.tla names "r1", one of Regions'],
			[
				'by a pick',
				'{CHOOSE q \\in Regions : TRUE}',
				`RegionWake: ${property} picks one of Regions`
			]
		] as const)
			it(`fails ${property} checked of one region, ${how}, by the region`, () => {
				const out = check_models(
					[small_wake()],
					edited('RegionWake', (text) =>
						text.replace(
							new RegExp(`^${property} == \\\\A r \\\\in Regions :`, 'm'),
							`${property} == \\A r \\in ${domain} :`
						)
					)
				);
				assert.ok(
					out.failures.some((f) => f.startsWith(said)),
					out.failures.join('\n') || 'no failure at all'
				);
			});

	for (const [how, guard, before] of [
		['as its guard', 'Bug("failed_hydrate_wipes") => ', ''],
		['through a definition', 'Wiped => ', 'Wiped == Bug("failed_hydrate_wipes")\n\n']
	] as const)
		it(`fails a property a planted bug switches off ${how}, where the design itself breaks it, by the property`, () => {
			const out = check_models(
				[small_wake()],
				edited('RegionWake', (text) =>
					text
						.replace(
							'ELSE IF Bug("failed_hydrate_wipes") THEN markup[r] ELSE "server"]',
							'ELSE IF Bug("failed_hydrate_wipes") THEN markup[r] ELSE markup[r]]'
						)
						.replace(/^FailedKeepsMarkup == /m, `${before}FailedKeepsMarkup == ${guard}`)
				)
			);
			assert.ok(
				out.failures.some((f) => f.startsWith('RegionWake: FailedKeepsMarkup reads Bug')),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	it('fails a model that drops a property of its promise together with the bug planted for it, by the property', () => {
		const wake = small_wake();
		const out = check_models(
			[
				{
					...wake,
					invariants: wake.invariants.filter((p) => p !== 'FailedKeepsMarkup'),
					bugs: wake.bugs.filter((b) => b.name !== 'failed_hydrate_wipes')
				}
			],
			MODULES
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith('RegionWake: no property it lists reads RegionPromise!FailedKeepsMarkup')
			),
			out.failures.join('\n') || 'no failure at all'
		);
	});

	it('runs a model that waives a property of its promise by name, and fails a waiver of one it reads or of none, by the waiver', () => {
		const whole = model('Whole');
		assert.deepEqual(check_models([whole], MODULES).failures, []);
		const { unread: _unread, ...none } = whole;
		assert.match(
			check_models([none], MODULES).failures[0] ?? '',
			/^Whole: no property it lists reads StalePromise!CanStillCome, StalePromise!ValueIsItsState, StalePromise!StaleOnlyWhenOut, and its model does not waive them/
		);
		for (const [op, said] of [
			['StalePromise!Settled', 'which a property it lists reads'],
			['StalePromise!Nowhere', 'which is no operator of a promise its design instances']
		] as const)
			assert.equal(
				check_models([{ ...whole, unread: { ...whole.unread, [op]: 'a test' } }], MODULES)
					.failures[0],
				`Whole: unread waives ${op}, ${said}${op.endsWith('Settled') ? ': a waiver names only what is left out' : ''}`
			);
	});

	for (const [antecedent, said] of [
		['[]<>(\\A q \\in Regions : wake[q] # "waking")', '<> (eventually)'],
		['<>[](\\A q \\in Regions : wake[q] # "waking")', '<> (eventually)'],
		['[](renders = 0)', '[] (always) outside an action property'],
		["[][renders' = renders]_vars", '[][...]_vars outside an action property'],
		[
			'((\\A q \\in Regions : wake[q] = "armed") ~> (\\A q \\in Regions : wake[q] = "cold"))',
			'~> more than once'
		]
	] as const)
		it(`fails a liveness property that holds only where ${antecedent} does, by the operator`, () => {
			const out = check_models(
				[small_wake()],
				edited('RegionWake', (text) =>
					text.replace(/^WakeSettles == /m, `WakeSettles == ${antecedent} => `)
				)
			);
			assert.ok(
				out.failures.some((f) =>
					f.startsWith(`RegionWake: RegionWake.tla, in WakeSettles, states ${said}`)
				),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	/** Lock, with one more constant `name` and a definition of the design that reads it, read by
	 *  its Init. */
	const lock_with = (name: string, reads: string) =>
		edited('Lock', (text) =>
			text.replace(/^CONSTANTS Owners, MaxTokens, MaxAsks$/m, `$&, ${name}`).replace(
				/^Init ==$/m,
				dedent`
						${reads}

						Init ==
						    /\\ ${reads.split(' ')[0]!} \\in BOOLEAN
					`
			)
		);

	for (const [what, name, value, least, reads] of [
		[
			'a set of kinds it names one by one',
			'Kinds',
			'{"css", "js"}',
			{ by_name: 2, why: 'a test: css and js are told apart' },
			'StylesFirst == "css" \\in Kinds'
		],
		[
			'a constant that is no size',
			'Policy',
			'"fast"',
			{ is: '"fast"', why: 'a test: the policy the code ships' },
			'Fast == Policy = "fast"'
		]
	] as const)
		it(`runs a design with ${what}, declared in the least sizes`, () => {
			const lock = model('Lock');
			const out = check_at(
				[{ ...lock, constants: { ...lock.constants, [name]: value } }],
				lock_with(name, reads),
				undefined,
				{ ...LEAST, Lock: { ...LEAST.Lock!, [name]: least } }
			);
			assert.deepEqual(out.failures, []);
		});

	for (const [what, name, value, least, reads, said] of [
		[
			'a set of names given a plain size',
			'Kinds',
			'{"css", "js"}',
			2,
			'StylesFirst == "css" \\in Kinds',
			'Lock: Kinds is a set of names, and LEAST gives it a plain size'
		],
		[
			'a constant that is no size, at a value other than its own',
			'Policy',
			'"slow"',
			{ is: '"fast"', why: 'a test: the policy the code ships' },
			'Fast == Policy = "fast"',
			'Lock: Policy = "slow", and LEAST holds it to "fast"'
		],
		[
			'a constant that is no size, with no value of its own',
			'Policy',
			'"fast"',
			1,
			'Fast == Policy = "fast"',
			'Lock: Policy = "fast" is no size (a set or a number)'
		]
	] as const)
		it(`fails a design with ${what}, by the constant`, () => {
			const lock = model('Lock');
			const out = check_at(
				[{ ...lock, constants: { ...lock.constants, [name]: value } }],
				lock_with(name, reads),
				undefined,
				{ ...LEAST, Lock: { ...LEAST.Lock!, [name]: least } }
			);
			assert.ok(
				out.failures.some((f) => f.startsWith(said)),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	for (const [constant, value, said] of [
		['MaxLeaves', '1', 'RegionWake: MaxLeaves = 1 is below its least size, 2'],
		['MaxVisits', '1', 'RegionWake: MaxVisits = 1 is below its least size, 2'],
		['Regions', '{"r1"}', 'RegionWake: Regions has 1, below its least size, 2'],
		['MaxSongs', '1', 'RegionWake: MaxSongs has no least size']
	] as const)
		it(`fails a model run with ${constant} = ${value}, below the least size the run keeps apart from it, by the size`, () => {
			const wake = model('RegionWake');
			const out = check_at(
				[{ ...wake, constants: { ...wake.constants, [constant]: value } }],
				MODULES
			);
			assert.ok(
				out.failures.some((f) => f.startsWith(said)),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	for (const value of ['{<<"a", 1>>}', '{{1, 2}}'])
		it(`counts ${value} by its elements, not by the commas inside them, by the size`, () => {
			const lock = model('Lock');
			const out = check_at(
				[{ ...lock, constants: { ...lock.constants, Pairs: value } }],
				lock_with('Pairs', 'HasPairs == Pairs # {}'),
				undefined,
				{ ...LEAST, Lock: { ...LEAST.Lock!, Pairs: 2 } }
			);
			assert.ok(
				out.failures.some((f) => f.startsWith('Lock: Pairs has 1, below its least size, 2')),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	it('fails a design that defines a size LEAST holds as its own operator, with the model running without it, by the size', () => {
		const flights = model('Flights');
		const { MaxFlights: _max, ...rest } = flights.constants;
		const modules = edited('Flights', (text) =>
			text.replace(
				/^CONSTANTS Callers, MaxFlights, Attempts$/m,
				dedent`
					CONSTANTS Callers, Attempts

					MaxFlights == 2
				`
			)
		);
		const out = check_at([{ ...flights, constants: rest }], modules);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith('Flights: its model runs no MaxFlights, and LEAST holds it to at least 3')
			),
			out.failures.join('\n') || 'no failure at all'
		);
		const kept = check_at([flights], modules);
		assert.ok(
			kept.failures.some((f) =>
				f.startsWith('Flights: Flights.tla defines MaxFlights, a constant LEAST gives a least size')
			),
			kept.failures.join('\n') || 'no failure at all'
		);
	});

	for (const [name, what, from, to, pinned] of [
		[
			'Flights',
			'a size read less one',
			/^Flights == 1\.\.MaxFlights$/m,
			'Flights == 1..(MaxFlights - 1)',
			29755
		],
		['PageRetry', 'a size read less one', /^Holes == 1\.\.N$/m, 'Holes == 1..(N - 1)', 28905],
		['PageRetry', 'a budget spent one early', /spent >= Budget$/m, 'spent >= Budget - 1', 28905]
	] as const)
		it(`fails ${name} with ${what}, by the states its model says it has`, () => {
			const out = check_at(
				[model(name)],
				edited(name, (text) => text.replace(from, to))
			);
			assert.ok(
				out.failures.some((f) =>
					new RegExp(
						`^${name}: with no bug planted, the design has \\d+ states at its sizes, and its model says ${pinned}`
					).test(f)
				),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	it('fails a design that declares a size and never reads it, so the model runs at its least size in name only, by the size', () => {
		const out = check_at(
			[model('Flights')],
			edited('Flights', (text) => text.replace(/^Flights == 1\.\.MaxFlights$/m, 'Flights == 1..2'))
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith('Flights: neither Init nor any step of Flights.tla reads MaxFlights')
			),
			out.failures.join('\n') || 'no failure at all'
		);
	});

	for (const [how, from] of [
		['an antecedent of its own', '(caller[c] = "waiting" /\\ Cardinality(Waiting(joined[c])) > 1)'],
		[
			'its promise over other words',
			'~P!Heard(caller[c] = "waiting" /\\ Cardinality(Waiting(joined[c])) > 1)'
		]
	] as const)
		it(`fails a liveness property that leads, by ${how}, only from the states where its planted bug shows, by the property`, () => {
			const out = check_at(
				[model('Flights')],
				edited('Flights', (text) =>
					text.replace('~P!Heard(caller[c] = "waiting") ~>', `${from} ~>`)
				)
			);
			assert.ok(
				out.failures.some((f) => f.startsWith('Flights: CallerHears leads from')),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	for (const [design, property, element, guard, before, said] of [
		['Flights', 'LastOutStops', 'f', 'f = 1 => ', '', 'f = 1'],
		['HydrateDrain', 'LeftHoldsNoTurn', 'r', 'r = 1 => ', '', 'r = 1'],
		[
			'Flights',
			'LastOutStops',
			'f',
			'First(f) => ',
			'First(g) == g \\in {1}\n\n',
			'g \\in {1}, in First'
		]
	] as const)
		it(`fails ${property} checked only where ${element} = 1, a number set's first element${before === '' ? '' : ', through a definition of its own'}, by the element`, () => {
			const out = check_at(
				[model(design)],
				edited(design, (text) =>
					text.replace(
						new RegExp(`^(${property} == \\\\A ${element} \\\\in \\w+ : )`, 'm'),
						`${before}$1${guard}`
					)
				)
			);
			assert.ok(
				out.failures.some((f) =>
					f.startsWith(
						`${design}: ${property} tells ${said.startsWith('g') ? 'g' : element} apart from the rest by ${said}`
					)
				),
				out.failures.join('\n') || 'no failure at all'
			);
		});

	it('fails a model that calls app code APP_CODE lists nothing for, and one APP_CODE lists that names none', () => {
		const wake = small_wake();
		assert.deepEqual(check_models([wake], MODULES, {}).failures, [
			'RegionWake: app_calls names app code the design calls, and APP_CODE (run.ts) lists no kinds of app code or moves for it: what the docs let the app do there is listed apart from the model'
		]);
		const { app_calls: _calls, ...none } = wake;
		assert.match(
			check_models([none], MODULES).failures[0] ?? '',
			/^RegionWake: APP_CODE lists the app code it calls \(module, mount, effects, render\), and its model names none/
		);
	});

	it('fails a design where a leave inside app code takes every region off, by the move', () => {
		const out = check_models(
			[small_wake()],
			edited('RegionWake', (text) =>
				text.replace(
					'    /\\ dom\' = [dom EXCEPT ![r] = "out"]',
					'    /\\ dom\' = IF InAppCall THEN [q \\in Regions |-> "out"] ELSE [dom EXCEPT ![r] = "out"]'
				)
			)
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith(
					'RegionWake: the app cannot leave exactly where the docs let it (AppMay_leave)'
				)
			),
			out.failures.join('\n')
		);
	});

	it('fails a limit that never holds, and one narrowed away from a kind of app code, by the move and the kind', () => {
		const wake = small_wake();
		const limits = wake.app_calls!.limits!;
		const never = check_models(
			[
				{
					...wake,
					app_calls: {
						...wake.app_calls!,
						limits: { ...limits, touch: 'FALSE' }
					}
				}
			],
			MODULES
		);
		assert.ok(
			never.failures.some((f) =>
				f.startsWith(
					'RegionWake: inside its module code, no state the design reaches lets the app touch (AppMayReach_touch_module holds'
				)
			),
			never.failures.join('\n')
		);
		const narrowed = `${limits.leave!} /\\ renders = 0`;
		const out = check_models(
			[
				{
					...wake,
					app_calls: {
						...wake.app_calls!,
						limits: { ...limits, leave: narrowed }
					}
				}
			],
			MODULES
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith(
					'RegionWake: inside its render code, no state the design reaches lets the app leave (AppMayReach_leave_render holds'
				)
			),
			out.failures.join('\n')
		);
		assert.ok(
			!out.failures.some((f) => f.includes('AppMayReach_leave_module')),
			out.failures.join('\n')
		);
	});

	it('fails a design that never reaches the app code it says it calls', () => {
		const out = check_models(
			[small_wake()],
			edited('RegionWake', (text) =>
				text.replace(/^Called\(kind, r, v, n\) == .*$/m, 'Called(kind, r, v, n) == NoCall')
			)
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith(
					'RegionWake: app_calls says the design calls app code (call), and no state it reaches is inside its module code'
				)
			),
			out.failures.join('\n')
		);
	});

	for (const [what, field, narrowing, guard] of [
		[
			'one region',
			'call',
			'Narrowed == IF call.r = (CHOOSE x \\in Regions : TRUE) THEN call ELSE NoCall',
			'~(InAppCall /\\ call.r # (CHOOSE x \\in Regions : TRUE))'
		],
		[
			'first attempts',
			'call',
			'Narrowed == IF call.n <= 1 THEN call ELSE NoCall',
			'~(InAppCall /\\ call.n > 1)'
		],
		[
			'one armed region',
			'wake',
			'Narrowed == [q \\in Regions |-> IF q = (CHOOSE x \\in Regions : TRUE) THEN wake[q] ELSE "cold"]',
			'~(InAppCall /\\ r # (CHOOSE x \\in Regions : TRUE))'
		]
	] as const)
		it(`fails a design that never touches inside app code outside ${what}, by the move, and a model that names an expression narrowed to ${what} as where the design keeps it, by the name`, () => {
			const wake = small_wake();
			const out = check_models(
				[wake],
				edited('RegionWake', (text) =>
					text.replace(/^Fires\(r\) ==$/m, `Fires(r) ==\n    /\\ ${guard}`)
				)
			);
			assert.ok(
				out.failures.some((f) => f.includes('AppMay_touch')),
				out.failures.join('\n') || 'no failure at all'
			);
			assert.match(
				check_models(
					[{ ...wake, app_calls: { ...wake.app_calls!, [field]: 'Narrowed' } }],
					edited('RegionWake', (text) => before_app(text, narrowing))
				).failures.join('\n'),
				/^RegionWake: app_calls names Narrowed as .*, which is no variable of the design/
			);
		});

	it('fails a design that never runs one kind of app code APP_CODE lists, by the kind', () => {
		const out = check_models(
			[small_wake()],
			edited('RegionWake', (text) =>
				text.replace(/^Updates\(r\) ==$/m, 'Updates(r) ==\n    /\\ FALSE')
			)
		);
		assert.ok(
			out.failures.some((f) =>
				f.startsWith(
					'RegionWake: app_calls says the design calls app code (call), and no state it reaches is inside its render code'
				)
			),
			out.failures.join('\n')
		);
	});
});
